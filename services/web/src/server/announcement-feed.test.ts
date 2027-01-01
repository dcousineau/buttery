import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ENV = ["POSTHOG_ENABLED", "POSTHOG_PROJECT_TOKEN", "POSTHOG_HOST", "ANNOUNCEMENT_OVERRIDE", "ANNOUNCEMENT_OVERRIDE_AUDIENCE"];
const original = Object.fromEntries(ENV.map((key) => [key, process.env[key]]));
const message = { id: "shared-lists", tone: "news", title: "Shared lists", dismissible: true };
const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();

const flagResponse = (payload: unknown, enabled = true) =>
  Response.json({ flags: { "system-announcement": { enabled, metadata: { payload: JSON.stringify(payload) } } }, errorsWhileComputingFlags: false });

/** A fresh module each time: the feed's memory is module state. */
async function load(env: Record<string, string> = { POSTHOG_ENABLED: "true", POSTHOG_PROJECT_TOKEN: "phc_test" }) {
  vi.resetModules();
  for (const key of ENV) delete process.env[key];
  Object.assign(process.env, env);
  return (await import("./announcement-feed")).getCurrentAnnouncement;
}

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2027-01-02T00:00:00Z"), toFake: ["Date"] });
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const key of ENV) {
    if (original[key] === undefined) delete process.env[key];
    else process.env[key] = original[key];
  }
});

describe("getCurrentAnnouncement", () => {
  it("asks PostHog about the audience and nobody in particular", async () => {
    const get = await load();
    fetchMock.mockImplementation(() => Promise.resolve(flagResponse(message)));
    expect(await get(true)).toEqual(message);
    const body = JSON.parse(fetchMock.mock.calls[0]?.[1].body as string) as Record<string, unknown>;
    expect(body).toMatchObject({ distinct_id: "announcement-audience-logged-in", person_properties: { logged_in: "true" }, evaluation_runtime: "server" });
  });

  it("shares one request between concurrent renders, then serves from memory", async () => {
    const get = await load();
    fetchMock.mockImplementation(() => Promise.resolve(flagResponse(message)));
    expect(await Promise.all([get(false), get(false)])).toEqual([message, message]);
    await get(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["the request fails", () => Promise.reject(new Error("down"))],
    ["PostHog errors", () => Promise.resolve(new Response("no", { status: 503 }))],
    ["PostHog could not compute it", () => Promise.resolve(Response.json({ flags: {}, errorsWhileComputingFlags: true }))],
    ["the quota is spent", () => Promise.resolve(Response.json({ flags: {}, quotaLimited: ["feature_flags"] }))],
  ])("keeps the last answer when %s", async (_name, failure) => {
    const get = await load();
    fetchMock.mockImplementationOnce(() => Promise.resolve(flagResponse(message)));
    await get(false);
    vi.setSystemTime(Date.now() + 61_000);
    fetchMock.mockImplementation(failure);
    await get(false);
    await vi.waitFor(() => expect(console.warn).toHaveBeenCalled());
    expect(await get(false)).toEqual(message);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("clears once the flag is switched off", async () => {
    const get = await load();
    fetchMock.mockImplementationOnce(() => Promise.resolve(flagResponse(message)));
    await get(false);
    vi.setSystemTime(Date.now() + 61_000);
    fetchMock.mockImplementation(() => Promise.resolve(flagResponse(message, false)));
    await vi.waitFor(async () => expect(await get(false)).toBeNull());
  });

  it("opens and closes on schedule without a new request", async () => {
    const get = await load();
    const scheduled = { ...message, startsAt: "2027-01-02T00:00:10Z", endsAt: "2027-01-02T00:00:20Z" };
    fetchMock.mockImplementation(() => Promise.resolve(flagResponse(scheduled)));
    expect(await get(false)).toBeNull();
    vi.setSystemTime(Date.parse("2027-01-02T00:00:15Z"));
    expect(await get(false)).toEqual(scheduled);
    vi.setSystemTime(Date.parse("2027-01-02T00:00:20Z"));
    expect(await get(false)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("shows nothing for a payload that breaks the contract", async () => {
    const get = await load();
    fetchMock.mockImplementation(() => Promise.resolve(flagResponse({ ...message, cta: { label: "x", href: "javascript:alert(1)" } })));
    expect(await get(false)).toBeNull();
    expect(console.error).toHaveBeenCalled();
  });

  it("never calls PostHog where it is disabled", async () => {
    const get = await load({ POSTHOG_PROJECT_TOKEN: "phc_test" });
    expect(await get(false)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("lets the local override pick an audience", async () => {
    const get = await load({ ANNOUNCEMENT_OVERRIDE: JSON.stringify(message), ANNOUNCEMENT_OVERRIDE_AUDIENCE: "logged-in" });
    expect(await get(false)).toBeNull();
    expect(await get(true)).toEqual(message);
  });
});
