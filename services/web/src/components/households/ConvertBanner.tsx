import { Link, useRouterState } from "@tanstack/react-router";
import { ArrowRight, CircleAlert, X } from "lucide-react";
import { Button } from "#/components/ui/button";
import { useActiveHouseholdId } from "#/lib/offline/use-household";
import { useConvertBannerDismissed } from "./convert-banner-dismissal";
import { useConversionNudge } from "./use-conversion-nudge";

/**
 * Asks an owner of a household made before groups to convert it, on every page
 * but settings (any path under `/settings`), where the conversion itself is.
 *
 * The close button hides it for that household on this device, remembered in
 * localStorage under a per-household key (`convert-banner-dismissal.ts`). It
 * stays hidden on the server and during hydration, so a dismissed banner never
 * flashes. Dismissing hides only this banner: the alert badge on Settings comes
 * from `useConversionNudge` and stays while the household is unconverted. Focus
 * moves to the main landmark the skip link targets, since the button it was on
 * is gone.
 *
 * It lives in the fixed header, so the measured `--header-height` grows with it
 * and every app view and the sidebar still fit under it. No live region: it is
 * standing page content, not news, and a screen reader would hear it on every
 * navigation.
 */
export function ConvertBanner() {
  const convert = useConversionNudge();
  const householdId = useActiveHouseholdId();
  const [dismissed, dismiss] = useConvertBannerDismissed(householdId);
  const onSettings = useRouterState({ select: (s) => s.location.pathname === "/settings" || s.location.pathname.startsWith("/settings/") });
  if (!convert || onSettings || dismissed) return null;

  return (
    <section aria-label="Convert your household" className="border-t-2 border-border bg-secondary text-secondary-foreground">
      <div className="flex items-center gap-4 px-3 py-3 sm:px-5">
        <CircleAlert aria-hidden="true" className="size-5 shrink-0" />
        {/* On a phone the button goes under the text, and the close button keeps the corner. */}
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2">
          <p className="m-0 min-w-0 flex-1 basis-60 text-sm text-pretty">
            <strong className="font-semibold">Your household can have an account of its own.</strong> It was made before Buttery used Groups, so its recipes are still drafts.
          </p>
          <Button size="sm" render={<Link to="/settings/household" />} nativeButton={false}>
            Convert to group
            <ArrowRight data-icon="inline-end" aria-hidden="true" />
          </Button>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Dismiss"
          onClick={() => {
            document.getElementById("main-content")?.focus({ preventScroll: true });
            dismiss();
          }}
        >
          <X aria-hidden="true" />
        </Button>
      </div>
    </section>
  );
}
