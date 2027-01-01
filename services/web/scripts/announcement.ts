/**
 * Manage the system announcement banner in production.
 *
 *   pnpm announcement status
 *   pnpm announcement publish --file message.json --audience everyone|logged-in [--yes]
 *   pnpm announcement end [--yes]
 *
 * `publish` and `end` print what would change and stop; `--yes` does it. Publish
 * replaces whatever is live: there is one announcement at a time.
 *
 * Needs a PostHog personal API key (feature_flag:read + feature_flag:write) in
 * POSTHOG_PERSONAL_API_KEY, or a file holding it via `--key-file`.
 */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import * as z from "zod";
import { ANNOUNCEMENT_FLAG, announcementPhase, announcementSchema, LOGGED_IN_PROPERTY, type Announcement } from "../src/lib/announcement.ts";
import { announcementFolds } from "../src/lib/announcement-folds.ts";

try {
  process.loadEnvFile();
} catch {
  // No .env: the key can still come from the environment or --key-file.
}

const API = process.env.POSTHOG_API_URL ?? "https://us.posthog.com";
const SITE = process.env.ANNOUNCEMENT_SITE_URL ?? "https://buttery.recipes";
const PROJECT = 538428;
const FLAGS = `/api/projects/${PROJECT}/feature_flags/`;

const AUDIENCES = ["everyone", "logged-in"] as const;
type Audience = (typeof AUDIENCES)[number];

const flagSchema = z.looseObject({
  id: z.number(),
  key: z.string(),
  active: z.boolean(),
  version: z.number().nullish(),
  filters: z.looseObject({
    groups: z.array(z.looseObject({ properties: z.array(z.looseObject({})).nullish(), rollout_percentage: z.number().nullish() })).optional(),
    payloads: z.record(z.string(), z.unknown()).nullish(),
  }),
});
type Flag = z.infer<typeof flagSchema>;

class UserError extends Error {}

function apiKey(keyFile: string | undefined): string {
  const key = (keyFile ? readFileSync(keyFile, "utf8") : (process.env.POSTHOG_PERSONAL_API_KEY ?? "")).trim();
  if (!key) throw new UserError("No PostHog key. Set POSTHOG_PERSONAL_API_KEY in services/web/.env or pass --key-file <path>.");
  return key;
}

async function call(key: string, method: string, path: string, body?: unknown): Promise<unknown> {
  const response = await fetch(API + path, {
    method,
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const text = await response.text();
  if (response.status === 409) throw new UserError(`Someone else changed the flag, or the change needs approval in PostHog. Run status, then try again.\n${text}`);
  if (!response.ok) throw new UserError(`PostHog answered ${response.status} to ${method} ${path}\n${text}`);
  return JSON.parse(text);
}

async function findFlag(key: string): Promise<Flag | null> {
  // `search` is a substring match, so the exact key is picked out here.
  const list = z.object({ results: z.array(z.looseObject({ key: z.string() })) }).parse(await call(key, "GET", `${FLAGS}?search=${ANNOUNCEMENT_FLAG}&limit=100`));
  const match = list.results.find((flag) => flag.key === ANNOUNCEMENT_FLAG);
  return match ? flagSchema.parse(match) : null;
}

function groupsFor(audience: Audience) {
  const properties = audience === "everyone" ? [] : [{ key: LOGGED_IN_PROPERTY, type: "person", value: ["true"], operator: "exact" }];
  return [{ properties, rollout_percentage: 100 }];
}

/** `null` when the condition was edited by hand into something this script does not write. */
function audienceOf(flag: Flag): Audience | null {
  const [group, ...rest] = flag.filters.groups ?? [];
  if (!group || rest.length > 0 || (group.rollout_percentage ?? 100) !== 100) return null;
  const [property, ...others] = group.properties ?? [];
  if (!property) return "everyone";
  const values: unknown[] = Array.isArray(property.value) ? property.value : [property.value];
  return others.length === 0 && property.key === LOGGED_IN_PROPERTY && property.operator === "exact" && values.length === 1 && values[0] === "true" ? "logged-in" : null;
}

function payloadOf(flag: Flag): { announcement: Announcement } | { problem: string } {
  const raw = flag.filters.payloads?.["true"];
  if (raw === undefined || raw === null) return { problem: "the flag has no payload" };
  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw) as unknown;
    } catch {
      return { problem: "the payload is not JSON" };
    }
  }
  const parsed = announcementSchema.safeParse(value);
  return parsed.success ? { announcement: parsed.data } : { problem: z.prettifyError(parsed.error) };
}

function describe(announcement: Announcement, audience: Audience | null): string {
  return [
    `  audience:    ${audience ?? "CUSTOM (edited by hand in PostHog)"}`,
    `  phase:       ${announcementPhase(announcement, Date.now())}`,
    `  layout:      ${announcementFolds(announcement) ? "folded: the body sits behind “More”" : "everything visible"}`,
    JSON.stringify(announcement, null, 2).replace(/^/gm, "  "),
  ].join("\n");
}

function describeFlag(flag: Flag | null): string {
  if (!flag) return "Nothing published: the flag does not exist yet.";
  const payload = payloadOf(flag);
  const state = flag.active ? "ON" : "OFF (nobody sees it)";
  if ("problem" in payload) return `Flag is ${state}, but the app shows nothing because ${payload.problem}`;
  return `Flag is ${state}\n${describe(payload.announcement, audienceOf(flag))}`;
}

/** What a signed-out visitor is being served right now. */
async function describeSite(): Promise<string> {
  try {
    const response = await fetch(SITE, { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) return `${SITE} answered ${response.status}; could not check the page.`;
    const id = /data-announcement="([^"]+)"/.exec(await response.text())?.[1];
    return `${SITE}, signed out: ${id ? `showing “${id}”` : "no banner"}. (Signed-in pages can't be checked from here.)`;
  } catch (err) {
    return `${SITE} could not be reached: ${String(err)}`;
  }
}

async function publish(key: string, file: string, audience: Audience, yes: boolean): Promise<void> {
  const parsed = announcementSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
  if (!parsed.success) throw new UserError(`${file} is not a valid announcement:\n${z.prettifyError(parsed.error)}`);
  const announcement = parsed.data;
  if (announcementPhase(announcement, Date.now()) === "ended") throw new UserError("endsAt is in the past, so nobody would see this.");

  const flag = await findFlag(key);
  if (flag && !flag.filters.groups) throw new UserError("The flag uses a newer PostHog format this script can't edit. Change it in PostHog.");
  console.log(`NOW\n${describeFlag(flag)}\n\nAFTER\n${describe(announcement, audience)}\n`);
  const previous = flag && payloadOf(flag);
  if (previous && "announcement" in previous && previous.announcement.id === announcement.id && previous.announcement.title !== announcement.title) {
    console.log(`Note: same id as before, so anyone who dismissed “${announcement.id}” will not see the new wording.\n`);
  }
  if (!yes) return console.log("Dry run. Nothing changed. Add --yes to publish.");

  const body = {
    name: "System announcement banner. Managed by `pnpm announcement`.",
    active: true,
    filters: { ...flag?.filters, groups: groupsFor(audience), payloads: { true: JSON.stringify(announcement) } },
    // Keeps the payload out of the flags posthog-js downloads in the browser.
    evaluation_runtime: "server",
    ensure_experience_continuity: false,
  };
  if (flag) await call(key, "PATCH", `${FLAGS}${flag.id}/`, { ...body, version: flag.version ?? undefined });
  else await call(key, "POST", FLAGS, { ...body, key: ANNOUNCEMENT_FLAG });

  const saved = await findFlag(key);
  const stored = saved && payloadOf(saved);
  if (!saved?.active || audienceOf(saved) !== audience || !stored || !("announcement" in stored) || JSON.stringify(stored.announcement) !== JSON.stringify(announcement)) {
    throw new UserError(`PostHog accepted the write but does not hold what was sent. It now says:\n${describeFlag(saved)}`);
  }
  console.log("Published. Servers pick it up within about a minute; open tabs within five more.");
}

async function end(key: string, yes: boolean): Promise<void> {
  const flag = await findFlag(key);
  console.log(describeFlag(flag));
  if (!flag?.active) return console.log("\nAlready off. Nothing to do.");
  if (!yes) return console.log("\nDry run. Nothing changed. Add --yes to take it down.");
  await call(key, "PATCH", `${FLAGS}${flag.id}/`, { active: false, version: flag.version ?? undefined });
  if ((await findFlag(key))?.active) throw new UserError("PostHog accepted the write but the flag is still on.");
  console.log("\nTaken down. Servers notice within about a minute; open tabs within five more.");
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { file: { type: "string" }, audience: { type: "string" }, "key-file": { type: "string" }, yes: { type: "boolean", default: false } },
  });
  const [command] = positionals;
  if (command === "status") {
    console.log(`${describeFlag(await findFlag(apiKey(values["key-file"])))}\n\n${await describeSite()}`);
  } else if (command === "publish") {
    const audience = AUDIENCES.find((name) => name === values.audience);
    if (!values.file || !audience) throw new UserError("publish needs --file <message.json> and --audience everyone|logged-in");
    await publish(apiKey(values["key-file"]), values.file, audience, values.yes);
  } else if (command === "end") {
    await end(apiKey(values["key-file"]), values.yes);
  } else {
    throw new UserError("Usage: pnpm announcement status | publish --file <message.json> --audience everyone|logged-in [--yes] | end [--yes]");
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof UserError ? err.message : err);
  process.exitCode = 1;
});
