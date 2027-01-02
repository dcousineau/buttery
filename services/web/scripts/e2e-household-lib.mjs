/* global process, console, fetch, URL, URLSearchParams */
// What the household end-to-end checks share: the local accounts, asking the group
// host and Postgres directly, and driving the app in a browser. LOCAL STACK ONLY.
//
// The host is asked with service auth from the local test accounts' passwords, so a
// PASS does not depend on the OAuth sessions under test.
import { createRequire } from "node:module";
import pg from "pg";

const { chromium } = createRequire(import.meta.url)("playwright");
process.loadEnvFile(new URL("../.env", import.meta.url));

export const APP = "http://127.0.0.1:3000";
export const PDS = "http://localhost:2583";
export const HOST = process.env.GROUP_HOST_URL ?? "http://localhost:2600";
// Two runs at once must not share a sign-in: give each its own pair, e.g.
// `E2E_OWNER=baker E2E_MEMBER=grill node …`. The names stay CHEF and SOUS.
const account = (name) => ({ handle: `${name}.test`, password: `devpw-${name}-000` });
export const CHEF = account(process.env.E2E_OWNER ?? "chef");
export const SOUS = account(process.env.E2E_MEMBER ?? "sous");

const shots = process.argv.find((a) => a.startsWith("--shots="))?.slice("--shots=".length);

export const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
export const one = async (sql, args) => (await db.query(sql, args)).rows[0];

let failures = 0;
export function check(label, ok, detail) {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${ok ? "" : `\n      got: ${JSON.stringify(detail)}`}`);
}
export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// --- asking the host ------------------------------------------------------

export const xrpc = async (base, nsid, { params, body, token } = {}) => {
  const res = await fetch(`${base}/xrpc/${nsid}${params ? `?${new URLSearchParams(params)}` : ""}`, {
    method: body ? "POST" : "GET",
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const hostDid = (await xrpc(HOST, "com.atproto.server.describeServer")).body.did;
for (const person of [CHEF, SOUS]) {
  const { body } = await xrpc(PDS, "com.atproto.server.createSession", { body: { identifier: person.handle, password: person.password } });
  Object.assign(person, { did: body.did, jwt: body.accessJwt });
}
export async function askHost(person, nsid, params) {
  const { body } = await xrpc(PDS, "com.atproto.server.getServiceAuth", { params: { aud: hostDid, lxm: nsid }, token: person.jwt });
  return xrpc(HOST, nsid, { params, token: body.token });
}
export const householdNamed = (name) => one("select h.id, h.deleted_at, g.* from household h left join household_group g on g.household_id = h.id where h.name = $1", [name]);

/** A household's group and space, as the host's space methods take them. */
export const spaceOf = (h) => ({ group: h.group_did, space: `at:space/${h.group_did}/recipes.buttery.household/self` });

/** The records of one collection in the household space, by key, read as `person`. */
export async function recordsIn(household, collection, person) {
  const records = [];
  let cursor;
  do {
    const { status, body } = await askHost(person, "org.atgrp.internal.listSpaceRecords", { ...spaceOf(household), collection, ...(cursor ? { cursor } : {}) });
    if (status !== 200) throw new Error(`the host refused to list the space: ${JSON.stringify(body)}`);
    records.push(...body.records);
    cursor = body.records.length ? body.cursor : undefined;
  } while (cursor);
  return new Map(records.filter((r) => r.collection === collection || r.uri?.includes(collection)).map((r) => [r.rkey ?? r.uri.split("/").at(-1), r.value ?? r.record]));
}

/** What `holds` answers, once it answers something. */
export async function until(label, holds) {
  for (let i = 0; i < 60; i++) {
    const found = await holds();
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`gave up waiting for ${label}`);
}

// --- driving the app ------------------------------------------------------

export const browser = await chromium.launch();

/** Type a local test password into the local PDS's own page, and consent. */
export async function passPds(page, person) {
  await page.waitForURL((url) => url.href.startsWith(PDS));
  await page.locator('input[type="password"]').fill(person.password);
  await page.locator('input[type="password"]').press("Enter");
  await page
    .getByRole("button", { name: /authorize|accept|allow/i })
    .first()
    .click();
}
export async function signIn(person) {
  const context = await browser.newContext();
  // A test run has no business asking the community's handle type-ahead anything.
  await context.route("https://typeahead.waow.tech/**", (route) => route.abort());
  const page = await context.newPage();
  await page.goto(`${APP}/login`, { waitUntil: "networkidle" });
  await page.getByLabel("Atmosphere handle").fill(person.handle);
  await page.locator("form").getByRole("button", { name: "Sign in", exact: true }).click();
  await passPds(page, person);
  await page.waitForURL(/\/(household|households\/switch|onboarding)$/);
  await page.waitForLoadState("networkidle");
  return page;
}
export const section = (page, title) => page.locator('[data-slot="card"]').filter({ has: page.getByRole("heading", { name: title }) });
export const shot = (page, name) => shots && page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });

/** Click, and wait for the page to say so. */
export async function act(button, settled) {
  await button.click();
  await settled.waitFor({ timeout: 20_000 });
}

export const title = (page, name) => page.getByRole("heading", { level: 1, name });

/** Make a household from wherever signing in left the page, and make it the active one. */
export async function makeHousehold(page, name) {
  if (page.url().endsWith("/onboarding")) {
    await page.getByRole("button", { name: "Create a household" }).first().click();
    await page.getByLabel("Household name").fill(name);
    await page.locator("form").getByRole("button", { name: "Create a household" }).click();
    await page.waitForURL(`${APP}/household`);
    return;
  }
  if (page.url().endsWith("/households/switch")) {
    await page.locator("main button").first().click();
    await page.waitForURL(`${APP}/household`);
  }
  await page.goto(`${APP}/settings/household`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "create another" }).click();
  await page.getByLabel("New household name").fill(name);
  await act(page.getByRole("button", { name: "Create another" }), title(page, name));
}

/** Bring `guest` into the household `host` has open, by an invite link. */
export async function invite(host, guest) {
  await host.goto(`${APP}/settings/household`, { waitUntil: "networkidle" });
  await host.getByRole("radio", { name: /Shareable link/ }).check({ force: true });
  await host.getByRole("button", { name: "Create invite" }).click();
  await host.getByText("Invite link", { exact: true }).waitFor();
  await guest.goto(await host.locator("input[readonly]").inputValue(), { waitUntil: "networkidle" });
  await guest.getByRole("button", { name: "Accept invite" }).click();
  await guest.waitForURL(`${APP}/household`);
}

/** Run the steps, then report. A step that throws ends the run as a failure, with what each page showed. */
export async function run(steps) {
  try {
    await steps();
  } catch (err) {
    failures++;
    console.log(`FAIL  stopped early: ${String(err instanceof Error ? err.stack : err)}`);
    for (const [i, context] of browser.contexts().entries()) {
      for (const page of context.pages()) {
        console.log(`      page ${i} at ${page.url()}: ${(await page.locator("body").innerText()).replaceAll(/\s+/g, " ").slice(0, 600)}`);
        await shot(page, `failed-${i}`);
      }
    }
  } finally {
    await browser.close();
    await db.end();
  }
  console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
  process.exitCode = failures ? 1 : 0;
}

/**
 * Run axe-core on the page as it stands and return its violations, worst first.
 * `scope` is a CSS selector to limit the check (a dialog, a card).
 */
export async function axe(page, scope) {
  await page.addScriptTag({ path: createRequire(import.meta.url).resolve("axe-core/axe.min.js") });
  const { violations } = await page.evaluate(
    (selector) => globalThis.axe.run(selector ? document.querySelector(selector) : document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"] }),
    scope ?? null,
  );
  const rank = { critical: 0, serious: 1, moderate: 2, minor: 3 };
  return violations
    .map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.map((n) => n.target.join(" ")).slice(0, 5) }))
    .sort((a, b) => (rank[a.impact] ?? 9) - (rank[b.impact] ?? 9));
}
