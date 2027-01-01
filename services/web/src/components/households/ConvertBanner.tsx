import { Link, useRouterState } from "@tanstack/react-router";
import { ArrowRight, CircleAlert } from "lucide-react";
import { Button } from "#/components/ui/button";
import { useConversionNudge } from "./use-conversion-nudge";

/**
 * Asks an owner of a household made before groups to convert it, on every page
 * but settings, where the conversion itself is.
 *
 * It lives in the fixed header, so the measured `--header-height` grows with it
 * and every app view and the sidebar still fit under it. No live region: it is
 * standing page content, not news, and a screen reader would hear it on every
 * navigation.
 */
export function ConvertBanner() {
  const convert = useConversionNudge();
  const onSettings = useRouterState({ select: (s) => s.location.pathname === "/households" });
  if (!convert || onSettings) return null;

  return (
    <section aria-label="Convert your household" className="border-t-2 border-border bg-secondary text-secondary-foreground">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-3 sm:px-5">
        <CircleAlert aria-hidden="true" className="size-5 shrink-0" />
        <p className="m-0 min-w-0 flex-1 text-sm text-pretty">
          <strong className="font-semibold">Your household can have an account of its own.</strong> It was made before Buttery used Groups, so its recipes are still drafts.
        </p>
        <Button size="sm" render={<Link to="/households" />} nativeButton={false}>
          Convert to group
          <ArrowRight data-icon="inline-end" aria-hidden="true" />
        </Button>
      </div>
    </section>
  );
}
