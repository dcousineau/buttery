/**
 * Handle suggestions for the sign-in field, from the community-run service
 * documented at https://typeahead.waow.tech/llms.txt.
 *
 * It is one person's free service, so everything here is about asking it as little
 * as possible. The browser calls it directly, because the service allows any origin,
 * needs no key, caches at its own edge and counts browsers by `Origin`; a hop through
 * Buttery would add nothing but a second place that sees what a visitor types.
 *
 * Suggestions are a convenience: every failure ends in "no suggestions", never in an
 * error, and nothing here can hold up typing or signing in.
 */

const ENDPOINT = "https://typeahead.waow.tech/xrpc/tech.waow.typeahead.searchActors";

/** One or two letters match half the network; the answer would be noise. */
export const MIN_PREFIX_LENGTH = 3;
/** A burst of typing is one question. The service suggests ~150 ms; this is slower on purpose. */
export const DEBOUNCE_MS = 400;
/** What the list shows. A shorter answer than this is also a complete one, which later letters can filter locally. */
export const RESULT_LIMIT = 6;
/** Even steady hunt-and-peck typing, one pause per letter, cannot ask more often than this. */
export const MIN_INTERVAL_MS = 1_000;
/** Signing in takes one to three questions. Someone past this is not being helped, so stop until the page is reloaded. */
export const MAX_REQUESTS_PER_PAGE = 12;
/** A suggestion later than this is no use, and a struggling service should not hold a connection for it. */
export const REQUEST_TIMEOUT_MS = 4_000;
/**
 * The quiet period after a failure, doubling with each one in a row. A minute, because
 * the service's limit is counted per minute. This is the usual path for a 429 too: it
 * sends `Retry-After`, but does not (2026-12) expose it to scripts on other origins.
 */
export const BACKOFF_MS = 60_000;
export const MAX_BACKOFF_MS = 15 * 60_000;

export interface HandleSuggestion {
  handle: string;
  displayName?: string;
  /** An `https:` profile image, on whatever host the service names. */
  avatar?: string;
}

type Listener = (suggestions: HandleSuggestion[]) => void;

/** What the field holds, as the service would be asked for it. */
export function normalizePrefix(value: string): string {
  return value.trim().replace(/^@/, "").toLowerCase();
}

/**
 * Only the start of a handle is ever sent. This keeps an email address, a DID or a
 * password typed into the wrong field from reaching a third party.
 */
const isHandlePrefix = (prefix: string) => prefix.length >= MIN_PREFIX_LENGTH && prefix.length <= 253 && /^[a-z0-9][a-z0-9.-]*$/.test(prefix);

const looksComplete = (prefix: string) => /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z][a-z0-9-]*[a-z0-9]$/.test(prefix);

function matches({ handle, displayName }: HandleSuggestion, prefix: string): boolean {
  return (
    handle.startsWith(prefix) ||
    (displayName ?? "")
      .toLowerCase()
      .split(/\s+/)
      .some((word) => word.startsWith(prefix))
  );
}

/** Keeps what the list shows, and nothing else. */
function readSuggestions(body: unknown): HandleSuggestion[] {
  const actors = (body as { actors?: unknown } | null)?.actors;
  if (!Array.isArray(actors)) throw new Error("Unexpected type-ahead response");
  const byHandle = new Map<string, HandleSuggestion>();
  for (const actor of actors as ({ handle?: unknown; displayName?: unknown; avatar?: unknown; labels?: unknown } | null)[]) {
    // `handle.invalid` is the network's placeholder for a handle that no longer resolves.
    if (typeof actor?.handle !== "string" || actor.handle === "handle.invalid") continue;
    const handle = actor.handle.toLowerCase();
    const displayName = typeof actor.displayName === "string" ? actor.displayName.trim() : "";
    // Any moderation label at all hides the image: this is a public, signed-out page,
    // and the labels include adult and graphic media and "do not show to signed-out
    // visitors". The handle and name still show, with the Atmosphere mark.
    const labelled = Array.isArray(actor.labels) ? actor.labels.length > 0 : actor.labels != null;
    const avatar = !labelled && typeof actor.avatar === "string" && actor.avatar.startsWith("https://") ? actor.avatar : undefined;
    byHandle.set(handle, { handle, ...(displayName && { displayName }), ...(avatar && { avatar }) });
  }
  return [...byHandle.values()].slice(0, RESULT_LIMIT);
}

/** `Retry-After` in milliseconds: it is either seconds or a date. */
function retryAfterMs(header: string | null): number | null {
  if (!header) return null;
  const ms = /^\d+$/.test(header.trim()) ? Number(header) * 1000 : Date.parse(header) - Date.now();
  return Number.isFinite(ms) ? Math.max(0, ms) : null;
}

/** One visitor's budget and cache. Make one per page load, not one per field. */
export function createHandleTypeahead() {
  const cache = new Map<string, { suggestions: HandleSuggestion[]; complete: boolean }>();
  let current = "";
  let listener: Listener = () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  let inFlight: AbortController | undefined;
  let requests = 0;
  let notBefore = 0;
  let failuresInARow = 0;

  /** The best answer already on hand, and whether asking could improve on it. */
  function known(prefix: string): { suggestions: HandleSuggestion[]; settled: boolean } {
    for (let length = prefix.length; length >= MIN_PREFIX_LENGTH; length--) {
      const hit = cache.get(prefix.slice(0, length));
      if (!hit) continue;
      if (length === prefix.length) return { suggestions: hit.suggestions, settled: true };
      const suggestions = hit.suggestions.filter((s) => matches(s, prefix));
      return { suggestions, settled: hit.complete || suggestions.some((s) => s.handle === prefix) };
    }
    return { suggestions: [], settled: false };
  }

  function cancel() {
    clearTimeout(timer);
    inFlight?.abort();
    inFlight = undefined;
  }

  /**
   * The field now holds `value`. Answers from what is already known straight away, and
   * asks the service only if that is not enough and the typing pauses.
   */
  function update(value: string, onSuggestions: Listener) {
    const previous = current;
    const prefix = normalizePrefix(value);
    listener = onSuggestions;
    clearTimeout(timer);
    // Pasted, autofilled, or otherwise whole at once: there is nothing to complete.
    const arrivedWhole = prefix.length - previous.length > 1 && looksComplete(prefix);
    if (!isHandlePrefix(prefix) || arrivedWhole) {
      cancel();
      current = prefix;
      listener([]);
      return;
    }
    current = prefix;
    const { suggestions, settled } = known(prefix);
    listener(suggestions);
    if (settled || requests >= MAX_REQUESTS_PER_PAGE) return;
    timer = setTimeout(() => void ask(prefix), DEBOUNCE_MS);
  }

  async function ask(prefix: string) {
    // A request that was still running when this was scheduled may have answered it.
    if (known(prefix).settled || requests >= MAX_REQUESTS_PER_PAGE || document.hidden) return;
    const wait = notBefore - Date.now();
    if (wait > 0) {
      // Wait out the gap between two requests, but let a back-off end in silence:
      // the next letter typed after it may ask again.
      if (failuresInARow === 0) timer = setTimeout(() => void ask(prefix), wait);
      return;
    }

    inFlight?.abort();
    const controller = new AbortController();
    inFlight = controller;
    requests++;
    notBefore = Date.now() + MIN_INTERVAL_MS;
    let retryAfter: number | null = null;
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, REQUEST_TIMEOUT_MS);
    try {
      // No headers of our own: they would add a preflight request, and there is nothing to say.
      const response = await fetch(`${ENDPOINT}?${new URLSearchParams({ q: prefix, limit: String(RESULT_LIMIT) })}`, {
        signal: controller.signal,
        credentials: "omit",
        referrerPolicy: "no-referrer",
      });
      if (!response.ok) {
        retryAfter = retryAfterMs(response.headers.get("retry-after"));
        throw new Error(`Type-ahead answered ${response.status}`);
      }
      const body: unknown = await response.json();
      const suggestions = readSuggestions(body);
      const returned = (body as { actors: unknown[] }).actors.length;
      cache.set(prefix, { suggestions, complete: returned < RESULT_LIMIT });
      failuresInARow = 0;
      if (!controller.signal.aborted && current.startsWith(prefix)) listener(known(current).suggestions);
    } catch {
      // Aborted because something newer replaced it: the service did nothing wrong.
      if (controller.signal.aborted && !timedOut) return;
      const backoff = retryAfter ?? Math.min(BACKOFF_MS * 2 ** failuresInARow, MAX_BACKOFF_MS);
      failuresInARow++;
      notBefore = Date.now() + Math.max(backoff, MIN_INTERVAL_MS);
    } finally {
      clearTimeout(timeout);
      if (inFlight === controller) inFlight = undefined;
    }
  }

  return { update, cancel };
}
