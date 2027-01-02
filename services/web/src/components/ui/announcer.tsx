import { useEffect, useRef } from "react";
import { useRouterState } from "@tanstack/react-router";
import { ANNOUNCER_ID, announce } from "#/lib/announce";

/**
 * The live region `announce()` speaks through, and what a page load would have done
 * for a screen reader that moving between routes does not: say the new page's title,
 * and take focus into the page when what had it is gone.
 *
 * `aria-live` is spelled out because Base UI hides the rest of the page from screen
 * readers while a dialog is open, except for elements that carry it.
 */
export function Announcer() {
  const pathname = useRouterState({ select: (s) => s.resolvedLocation?.pathname });
  const last = useRef<string | undefined>(undefined);

  useEffect(() => {
    const arrived = last.current;
    last.current = pathname;
    if (arrived === undefined || arrived === pathname) return;
    // After the new page has set its title, and focused anything it means to.
    const timer = setTimeout(() => {
      announce(document.title);
      if (document.activeElement === document.body) document.getElementById("main-content")?.focus({ preventScroll: true });
    }, 100);
    return () => clearTimeout(timer);
  }, [pathname]);

  return <div id={ANNOUNCER_ID} aria-live="polite" className="sr-only" />;
}
