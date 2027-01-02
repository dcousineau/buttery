import { useCallback, useSyncExternalStore } from "react";
import { readJSON, writeJSON } from "#/lib/timers/storage";

/** One key per household: dismissing for one must not hide it for another. */
export function convertBannerDismissedKey(householdId: string): string {
  return `buttery:convert-banner-dismissed:${householdId}`;
}

/**
 * Households dismissed during this page's life. localStorage can throw on write
 * (private mode); this keeps the banner hidden until reload anyway.
 */
const dismissedThisSession = new Set<string>();
const listeners = new Set<() => void>();

function isDismissed(householdId: string): boolean {
  return dismissedThisSession.has(householdId) || readJSON<boolean>(convertBannerDismissedKey(householdId)) === true;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Another tab dismissing it hides it here too.
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

/** Remember the dismissal for this household and tell every subscriber. */
export function dismissConvertBanner(householdId: string): void {
  dismissedThisSession.add(householdId);
  writeJSON(convertBannerDismissedKey(householdId), true);
  for (const listener of listeners) listener();
}

/**
 * Whether this household's convert banner was dismissed. Reports `true` on the
 * server and during hydration (the banner stays hidden), then the stored answer
 * on the client, so a dismissed banner never flashes and markup always matches.
 * `null` household (not resolved yet) counts as dismissed.
 */
export function useConvertBannerDismissed(householdId: string | null): [dismissed: boolean, dismiss: () => void] {
  const dismissed = useSyncExternalStore(
    subscribe,
    () => householdId === null || isDismissed(householdId),
    () => true,
  );
  const dismiss = useCallback(() => {
    if (householdId !== null) dismissConvertBanner(householdId);
  }, [householdId]);
  return [dismissed, dismiss];
}
