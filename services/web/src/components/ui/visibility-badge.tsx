import type { ComponentProps, ReactNode } from "react";
import { CloudOff, CloudUpload, Globe, House, type LucideIcon, Pencil } from "lucide-react";
import type { RecipeDisplayState, RecipeVisibility } from "#/lib/recipes/visibility";
import { Badge } from "./badge";
import { PendingNotice } from "./button";
import { cn } from "#/lib/utils";

/**
 * The one drawing of draft / household only / public (spaces plan §2.2).
 *
 * Two shapes of the same vocabulary: `VisibilityBadge` where there is room for
 * words, `VisibilityGlyph` in a dense row. Each state has its own silhouette and
 * its own words, so neither shape ever asks colour to carry the meaning.
 *
 * `edited` and `pending` are markers beside the state, not states: a public
 * recipe the household has changed is still public.
 */

export const VISIBILITY: Record<RecipeVisibility, { icon: LucideIcon; short: string; label: string }> = {
  draft: { icon: CloudOff, short: "Draft", label: "Draft — only in Buttery" },
  household: { icon: House, short: "Household only", label: "Household only" },
  public: { icon: Globe, short: "Public", label: "Public" },
};

const EDITED = { icon: Pencil, label: "Edited for your household" };
const PENDING = { icon: CloudUpload, label: "Not yet saved to household" };

/** The state fields of any recipe or collection DTO; a literal may name just the state. */
type StateProps = Pick<RecipeDisplayState, "visibility"> & Partial<RecipeDisplayState>;

function markersFor({ edited, pending }: Partial<RecipeDisplayState>) {
  return [edited ? EDITED : null, pending ? PENDING : null].filter((marker) => marker !== null);
}

/**
 * The state as a pill, plus a pill per marker. The pills are siblings with no
 * wrapper, so they sit in the caller's own wrapping row.
 *
 * `action` turns the state pill into a button — "Draft · Make public" — for a
 * surface where the state is also the way out of it. While `pending` it keeps
 * focus, as the shared Button does: `disabled` is for when it can't be pressed.
 */
export function VisibilityBadge({
  visibility,
  edited,
  pending,
  action,
  className,
}: StateProps & {
  action?: { label: ReactNode; pending?: boolean } & Pick<ComponentProps<"button">, "onClick" | "disabled" | "title">;
  /** Applied to every pill. */
  className?: string;
}) {
  const { icon: Icon, short, label } = VISIBILITY[visibility];
  return (
    <>
      {action ? (
        <Badge
          variant="secondary"
          size="xs"
          className={cn("not-disabled:not-aria-busy:hover:bg-accent disabled:opacity-60 aria-busy:opacity-60", className)}
          render={
            <button
              type="button"
              onClick={action.pending ? undefined : action.onClick}
              disabled={action.disabled}
              aria-busy={action.pending || undefined}
              title={action.title ?? label}
            />
          }
        >
          <Icon aria-hidden="true" />
          {short} · {action.label}
          {action.pending ? <PendingNotice /> : null}
        </Badge>
      ) : (
        <Badge variant={visibility === "public" ? "outline" : "secondary"} size="xs" className={className}>
          <Icon aria-hidden="true" />
          {label}
        </Badge>
      )}
      {markersFor({ edited, pending }).map((marker) => (
        <Badge key={marker.label} variant="outline" size="xs" className={className}>
          <marker.icon aria-hidden="true" />
          {marker.label}
        </Badge>
      ))}
    </>
  );
}

/** The state as a bare 12px glyph for a list row, plus a glyph per marker. */
export function VisibilityGlyph({ visibility, edited, pending }: StateProps) {
  return [VISIBILITY[visibility], ...markersFor({ edited, pending })].map(({ icon: Icon, label }) => (
    <span key={label} role="img" aria-label={label} title={label} className="inline-flex shrink-0 text-muted-foreground">
      <Icon className="size-3" aria-hidden="true" />
    </span>
  ));
}
