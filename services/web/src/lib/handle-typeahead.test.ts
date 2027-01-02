import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BACKOFF_MS,
  createHandleTypeahead,
  DEBOUNCE_MS,
  type HandleSuggestion,
  MAX_REQUESTS_PER_PAGE,
  MIN_INTERVAL_MS,
  normalizePrefix,
  REQUEST_TIMEOUT_MS,
  RESULT_LIMIT,
} from "./handle-typeahead";

type Reply = { status?: number; headers?: Record<string, string>; body?: unknown; hang?: boolean };

const page = { hidden: false };
const calls: { url: URL; init: RequestInit }[] = [];
let reply: (prefix: string) => Reply;
let shown: string[];
let typeahead: ReturnType<typeof createHandleTypeahead>;

const actors = (...handles: string[]) => ({ body: { actors: handles.map((handle) => ({ did: `did:plc:${handle}`, handle })) } });
/** A full page of results, so the service may know more than it returned. */
const fullPage = (prefix: string) => actors(...Array.from({ length: RESULT_LIMIT }, (_, i) => `${prefix}${i}.example`));
const show = (suggestions: HandleSuggestion[]) => {
  shown = suggestions.map((s) => s.handle);
};
const type = (value: string) => typeahead.update(value, show);
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const asked = () => calls.map((call) => call.url.searchParams.get("q"));

beforeEach(() => {
  vi.useFakeTimers();
  page.hidden = false;
  calls.length = 0;
  shown = [];
  reply = fullPage;
  typeahead = createHandleTypeahead();
  vi.stubGlobal("document", page);
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    calls.push({ url: new URL(url), init });
    const { status = 200, headers, body, hang } = reply(new URL(url).searchParams.get("q") ?? "");
    return new Promise<Response>((resolve, reject) => {
      init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      if (!hang) resolve(new Response(JSON.stringify(body ?? {}), { status, headers }));
    });
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("what is asked", () => {
  it("asks once for a burst of typing, after the pause", async () => {
    for (const value of ["a", "al", "ali", "alic", "alice"]) {
      type(value);
      await wait(100);
    }
    expect(calls).toHaveLength(0);
    await wait(DEBOUNCE_MS);
    expect(asked()).toEqual(["alice"]);
    expect(shown).toHaveLength(RESULT_LIMIT);
  });

  it("sends the prefix and a small limit, and nothing that identifies anyone", async () => {
    type("@Ali");
    await wait(DEBOUNCE_MS);
    expect(calls[0].url.href).toBe(`https://typeahead.waow.tech/xrpc/tech.waow.typeahead.searchActors?q=ali&limit=${RESULT_LIMIT}`);
    expect(calls[0].init).toMatchObject({ credentials: "omit", referrerPolicy: "no-referrer" });
    expect(calls[0].init.headers).toBeUndefined();
  });

  it.each(["", "al", "@al", "  al  ", "alice@mail.example", "did:plc:abc", "hunter2!", "two words", ".com"])("never asks about %j", async (value) => {
    type(value);
    await wait(60_000);
    expect(calls).toHaveLength(0);
  });

  it("does not ask about a whole handle that arrives at once", async () => {
    type("chef.test");
    await wait(60_000);
    expect(calls).toHaveLength(0);
  });

  it("does not ask from a hidden tab, and does not catch up later", async () => {
    type("ali");
    page.hidden = true;
    await wait(DEBOUNCE_MS);
    page.hidden = false;
    await wait(60_000);
    expect(calls).toHaveLength(0);
  });

  it("does not ask after being cancelled", async () => {
    type("ali");
    typeahead.cancel();
    await wait(60_000);
    expect(calls).toHaveLength(0);
  });
});

describe("one at a time", () => {
  it("aborts the running request when a newer one starts, and ignores it", async () => {
    reply = (prefix) => (prefix === "ali" ? { hang: true } : fullPage(prefix));
    type("ali");
    await wait(DEBOUNCE_MS);
    type("alic");
    expect(calls[0].init.signal?.aborted).toBe(false);
    await wait(MIN_INTERVAL_MS);
    expect(calls[0].init.signal?.aborted).toBe(true);
    expect(asked()).toEqual(["ali", "alic"]);
    expect(shown[0]).toBe("alic0.example");
  });

  it("keeps the minimum gap between two requests", async () => {
    type("ali");
    await wait(DEBOUNCE_MS);
    type("bob");
    await wait(MIN_INTERVAL_MS - 1);
    expect(asked()).toEqual(["ali"]);
    await wait(1);
    expect(asked()).toEqual(["ali", "bob"]);
  });
});

describe("what is remembered", () => {
  it("answers a prefix it has seen without asking", async () => {
    type("ali");
    await wait(MIN_INTERVAL_MS);
    type("bob");
    await wait(MIN_INTERVAL_MS);
    type("ALI");
    expect(shown[0]).toBe("ali0.example");
    await wait(60_000);
    expect(asked()).toEqual(["ali", "bob"]);
  });

  it("narrows a complete answer locally, by handle or display name", async () => {
    reply = () => ({
      body: {
        actors: [
          { handle: "alice.example", avatar: "https://cdn.example/a.jpg" },
          { handle: "cook.example", displayName: "Chef Alicia" },
          { handle: "alistair.example" },
          { handle: "handle.invalid", displayName: "Alice" },
        ],
      },
    });
    type("ali");
    await wait(DEBOUNCE_MS);
    expect(shown).toEqual(["alice.example", "cook.example", "alistair.example"]);
    type("alic");
    expect(shown).toEqual(["alice.example", "cook.example"]);
    type("alicx");
    expect(shown).toEqual([]);
    await wait(60_000);
    expect(calls).toHaveLength(1);
  });

  it("keeps a profile image only when it is an https address", async () => {
    let got: HandleSuggestion[] = [];
    reply = () => ({
      body: {
        actors: [
          { handle: "alice.example", avatar: "https://cdn.example/a.jpg", did: "did:plc:x", labels: [] },
          { handle: "alicia.example", avatar: "http://cdn.example/b.jpg" },
          { handle: "alina.example", avatar: 7 },
        ],
      },
    });
    typeahead.update("ali", (suggestions) => {
      got = suggestions;
    });
    await wait(DEBOUNCE_MS);
    expect(got).toEqual([{ handle: "alice.example", avatar: "https://cdn.example/a.jpg" }, { handle: "alicia.example" }, { handle: "alina.example" }]);
  });

  it("shows no profile image for an account that carries any moderation label", async () => {
    let got: HandleSuggestion[] = [];
    reply = () => ({
      body: {
        actors: [
          { handle: "alice.example", avatar: "https://cdn.example/a.jpg", labels: [{ val: "porn" }] },
          { handle: "alicia.example", avatar: "https://cdn.example/b.jpg", labels: [{ val: "!no-unauthenticated" }] },
          { handle: "alina.example", avatar: "https://cdn.example/c.jpg", labels: "odd" },
          { handle: "alix.example", avatar: "https://cdn.example/d.jpg", labels: [] },
        ],
      },
    });
    typeahead.update("ali", (suggestions) => {
      got = suggestions;
    });
    await wait(DEBOUNCE_MS);
    expect(got).toEqual([{ handle: "alice.example" }, { handle: "alicia.example" }, { handle: "alina.example" }, { handle: "alix.example", avatar: "https://cdn.example/d.jpg" }]);
  });

  it("asks again when the shorter answer was cut off", async () => {
    type("ali");
    await wait(MIN_INTERVAL_MS);
    type("alic");
    await wait(MIN_INTERVAL_MS);
    expect(asked()).toEqual(["ali", "alic"]);
  });

  it("uses an answer that lands while the next question is waiting", async () => {
    let answer = () => {};
    vi.stubGlobal("fetch", (url: string) => {
      calls.push({ url: new URL(url), init: {} });
      return new Promise<Response>((resolve) => {
        answer = () => resolve(new Response(JSON.stringify(actors("alice.example").body)));
      });
    });
    type("ali");
    await wait(DEBOUNCE_MS);
    type("alic");
    answer();
    await wait(60_000);
    expect(shown).toEqual(["alice.example"]);
    expect(calls).toHaveLength(1);
  });
});

describe("when to stop", () => {
  it("stops for good at the ceiling, and still answers from memory", async () => {
    for (let i = 0; i < MAX_REQUESTS_PER_PAGE + 5; i++) {
      type(`cook${i}x`);
      await wait(MIN_INTERVAL_MS);
    }
    expect(calls).toHaveLength(MAX_REQUESTS_PER_PAGE);
    type("cook0x");
    expect(shown).toHaveLength(RESULT_LIMIT);
  });

  const failThen = async (failure: Reply) => {
    reply = () => failure;
    type("ali");
    await wait(DEBOUNCE_MS);
    expect(shown).toEqual([]);
    reply = fullPage;
  };

  it("waits as long as Retry-After says after a 429, without retrying by itself", async () => {
    await failThen({ status: 429, headers: { "retry-after": "120" } });
    await wait(119_000 - DEBOUNCE_MS);
    type("bob");
    await wait(DEBOUNCE_MS);
    expect(calls).toHaveLength(1);
    await wait(60_000);
    expect(calls).toHaveLength(1);
    type("bobb");
    await wait(DEBOUNCE_MS);
    expect(asked()).toEqual(["ali", "bobb"]);
  });

  it.each([
    ["a 429 without Retry-After", { status: 429 }],
    ["a 503", { status: 503 }],
    ["an answer it cannot read", { body: { nope: true } }],
  ])("backs off after %s, for longer each time", async (_, failure) => {
    await failThen(failure);
    type("bob");
    await wait(BACKOFF_MS - DEBOUNCE_MS);
    expect(calls).toHaveLength(1);

    reply = () => failure;
    type("carol");
    await wait(DEBOUNCE_MS);
    expect(calls).toHaveLength(2);
    await wait(BACKOFF_MS);
    type("dave");
    await wait(DEBOUNCE_MS);
    expect(calls).toHaveLength(2);
    await wait(BACKOFF_MS);
    type("erin");
    await wait(DEBOUNCE_MS);
    expect(calls).toHaveLength(3);
  });

  it("gives up on a slow answer and backs off", async () => {
    await failThen({ hang: true });
    await wait(REQUEST_TIMEOUT_MS);
    expect(calls[0].init.signal?.aborted).toBe(true);
    type("bob");
    await wait(BACKOFF_MS / 2);
    expect(calls).toHaveLength(1);
  });
});

it("normalises what was typed", () => {
  expect(normalizePrefix("  @Alice.Example ")).toBe("alice.example");
});
