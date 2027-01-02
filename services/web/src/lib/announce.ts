/** The page's one live region for news that has no words of its own on screen (`ui/announcer.tsx`). */
export const ANNOUNCER_ID = "announcer";

/** Long enough to be read, short enough not to be found later by someone reading down the page. */
const CLEAR_AFTER_MS = 5_000;

let clearing: ReturnType<typeof setTimeout> | undefined;

/**
 * Have a screen reader say `text` when it is next free. For what a sighted person
 * sees happen and nothing else says: a button that started working, a link copied.
 * Text already in a `role="status"` or `role="alert"` says itself.
 */
export function announce(text: string): void {
  const region = document.getElementById(ANNOUNCER_ID);
  if (!region) return;
  clearTimeout(clearing);
  // A new node each time, so that the same words twice are two pieces of news.
  region.replaceChildren(document.createTextNode(text));
  clearing = setTimeout(() => region.replaceChildren(), CLEAR_AFTER_MS);
}
