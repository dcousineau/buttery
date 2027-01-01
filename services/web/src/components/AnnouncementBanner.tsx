import { useMutation, useQuery } from "@tanstack/react-query";
import { ChevronDown, Clock, ExternalLink, Megaphone, TriangleAlert, X } from "lucide-react";
import { useEffect } from "react";
import { Button } from "#/components/ui/button";
import { useAnalytics } from "#/lib/analytics";
import type { Announcement } from "#/lib/announcement";
import { announcementFolds } from "#/lib/announcement-folds";
import { announcementQuery, dismissAnnouncementMutation } from "#/lib/api";
import { cn } from "#/lib/utils";

/** Fills get louder with severity: pale butter, butter, red. */
const TONES: Record<Announcement["tone"], { label: string; Icon: typeof Clock; fill: string }> = {
  news: { label: "News", Icon: Megaphone, fill: "bg-accent text-accent-foreground" },
  notice: { label: "Notice", Icon: Clock, fill: "bg-secondary text-secondary-foreground" },
  outage: { label: "Outage", Icon: TriangleAlert, fill: "bg-destructive text-primary-foreground" },
};

/** `--ring` is red in light mode and disappears on the outage fill, so focus here
 * takes the text colour. It is drawn inward because the strip meets the viewport edge. */
const FOCUS = "focus-visible:outline-3 focus-visible:outline-current";

function CtaLink({ cta, onClick }: { cta: NonNullable<Announcement["cta"]>; onClick: () => void }) {
  const external = !cta.href.startsWith("/");
  return (
    <a
      href={cta.href}
      {...(external ? { target: "_blank", rel: "noreferrer" } : {})}
      onClick={onClick}
      // The pseudo-element gives the link a 44px tap area without adding height.
      className={cn(
        "relative rounded-xs font-semibold whitespace-nowrap underline decoration-2 underline-offset-3 hover:decoration-3 focus-visible:outline-offset-1 touch:after:absolute touch:after:-inset-x-1 touch:after:-inset-y-3.5",
        FOCUS,
      )}
    >
      {cta.label}
      {external && (
        <>
          <ExternalLink className="ml-1 inline size-3.5 align-[-0.125em]" aria-hidden="true" />
          <span className="sr-only"> (opens in a new tab)</span>
        </>
      )}
    </a>
  );
}

type CopyProps = { announcement: Announcement; onCtaClick: () => void };

function RunningCopy({ announcement: { title, body, cta }, onCtaClick }: CopyProps) {
  return (
    <p className="m-0 py-1 text-pretty touch:py-3">
      <strong className={cn("mr-1 font-semibold", body && "min-[360px]:max-sm:block")}>{title}</strong>
      {body && (
        <>
          <span className="sr-only">.</span> <span className="mr-1">{body}</span>
        </>
      )}
      {cta && (
        <>
          {" "}
          <CtaLink cta={cta} onClick={onCtaClick} />
        </>
      )}
    </p>
  );
}

/** Native disclosure: works before hydration, and the whole title is the target. */
function FoldedCopy({ announcement: { title, body, cta }, onCtaClick }: CopyProps) {
  return (
    <details className="group">
      <summary
        className={cn("-mx-1.5 w-fit list-none rounded-md px-1.5 py-1 focus-visible:-outline-offset-3 touch:py-3 touch:group-open:pb-1 [&::-webkit-details-marker]:hidden", FOCUS)}
      >
        <strong className="font-semibold">{title}</strong>{" "}
        <span className="ml-1 whitespace-nowrap underline decoration-2 underline-offset-3">
          <span className="group-open:hidden">More</span>
          <span className="hidden group-open:inline">Less</span>
        </span>
        <ChevronDown className="ml-0.5 inline size-4 align-[-0.2em] group-open:rotate-180" aria-hidden="true" />
      </summary>
      <p className="m-0 max-w-prose pb-2 text-pretty touch:pb-3">
        <span className="mr-1">{body}</span>
        {cta && (
          <>
            {" "}
            <CtaLink cta={cta} onClick={onCtaClick} />
          </>
        )}
      </p>
    </details>
  );
}

/** Moving between the two shells remounts the header; that is not a second view. */
let lastShownId: string | null = null;

function Ribbon({ announcement }: { announcement: Announcement }) {
  const { id, tone, dismissible } = announcement;
  const { label, Icon, fill } = TONES[tone];
  const Copy = announcementFolds(announcement) ? FoldedCopy : RunningCopy;
  const { posthog } = useAnalytics();
  const { mutate: dismiss } = useMutation(dismissAnnouncementMutation());

  useEffect(() => {
    if (lastShownId === id) return;
    lastShownId = id;
    posthog.capture("announcement_shown", { announcement_id: id, tone });
  }, [id, tone, posthog]);

  return (
    // `scripts/announcement.ts status` looks for the data attribute on the live site.
    <section aria-label="Announcement" data-announcement={id} className={cn("border-b-2 border-border pt-[env(safe-area-inset-top)]", fill)}>
      <div className="flex items-start gap-2 px-3 py-1.5 text-sm/5 sm:px-5 touch:py-0">
        <span className="flex h-7 shrink-0 items-center touch:h-11">
          <Icon className="size-4" aria-hidden="true" />
          <span className="sr-only">{label}:</span>
        </span>
        <div className="min-w-0 flex-1">
          <Copy announcement={announcement} onCtaClick={() => posthog.capture("announcement_clicked", { announcement_id: id, tone })} />
        </div>
        {dismissible && (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Dismiss announcement"
            onClick={() => {
              posthog.capture("announcement_dismissed", { announcement_id: id, tone });
              // This button is about to unmount; without a new home, focus falls
              // back to the top of the document.
              document.getElementById("main-content")?.focus({ preventScroll: true });
              dismiss(id);
            }}
            // Negative margin puts the glyph, not its box, on the header gutter.
            className={cn(
              "-mr-1.5 hover:bg-current/15 hover:text-current focus-visible:border-transparent focus-visible:-outline-offset-3 touch:-mr-3 dark:hover:bg-current/15",
              FOCUS,
            )}
          >
            <X />
          </Button>
        )}
      </div>
    </section>
  );
}

/**
 * The strip across the very top of the header, or nothing.
 *
 * The live region outlives its content so that an outage picked up by a
 * background refetch is read out; one already in the page at load is not.
 */
export function AnnouncementBanner() {
  const { data: announcement } = useQuery(announcementQuery());
  return <div aria-live="polite">{announcement && <Ribbon key={announcement.id} announcement={announcement} />}</div>;
}
