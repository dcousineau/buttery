import { announcementPhase, announcementSchema, type Announcement } from "#/lib/announcement";
import { fetchAnnouncementPayload } from "#/lib/posthog-server";

/**
 * The server's copy of the current announcement, one per audience.
 *
 * Every page render asks for it, so PostHog is consulted at most once a minute
 * per audience and never in the path of a render, except the first one after
 * boot. When PostHog can't answer, the last answer stands: an outage banner must
 * not vanish because PostHog is having trouble too.
 */
const FRESH_MS = 60_000;

type Entry = { payload: unknown; checkedAt: number; refresh: Promise<void> | null };

const entries = new Map<boolean, Entry>();

async function refresh(entry: Entry, loggedIn: boolean): Promise<void> {
  try {
    entry.payload = await fetchAnnouncementPayload(loggedIn);
  } catch (err) {
    console.warn("[announcement] PostHog read failed; keeping the last answer", err);
  } finally {
    entry.checkedAt = Date.now();
    entry.refresh = null;
  }
}

async function currentPayload(loggedIn: boolean): Promise<unknown> {
  // PostHog is off outside production, so this is how a banner is seen locally.
  const override = process.env.ANNOUNCEMENT_OVERRIDE;
  if (override) return process.env.ANNOUNCEMENT_OVERRIDE_AUDIENCE === "logged-in" && !loggedIn ? null : override;

  let entry = entries.get(loggedIn);
  const cold = !entry;
  if (!entry) {
    entry = { payload: null, checkedAt: 0, refresh: null };
    entries.set(loggedIn, entry);
  }
  if (!entry.refresh && Date.now() - entry.checkedAt > FRESH_MS) entry.refresh = refresh(entry, loggedIn);
  if (cold || entry.checkedAt === 0) await entry.refresh;
  return entry.payload;
}

/** The announcement this audience should see right now. Never throws. */
export async function getCurrentAnnouncement(loggedIn: boolean): Promise<Announcement | null> {
  const payload = await currentPayload(loggedIn);
  if (payload === null || payload === undefined) return null;
  let value: unknown = payload;
  if (typeof payload === "string") {
    try {
      value = JSON.parse(payload) as unknown;
    } catch {
      // Falls through to the schema, which rejects a bare string.
    }
  }
  const parsed = announcementSchema.safeParse(value);
  if (!parsed.success) {
    console.error("[announcement] payload rejected; showing nothing", parsed.error.issues);
    return null;
  }
  return announcementPhase(parsed.data, Date.now()) === "live" ? parsed.data : null;
}
