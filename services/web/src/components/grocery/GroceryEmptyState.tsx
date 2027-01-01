import { Link } from "@tanstack/react-router";
import { BookOpenText, CalendarRange, ShoppingBasket } from "lucide-react";
import { Button } from "#/components/ui/button";
import { EmptyState } from "#/components/ui/patterns";

/**
 * The two flavours of "there is nothing here", kept apart the way
 * `RecipeLedger` keeps them apart: a list that has never had anything on it is a
 * different message from a list you have just finished shopping.
 *
 * - `empty` — nothing has been added. It explains where lines come from and
 *   points at the two places they come from, because a shopping list with no
 *   entry point is a dead end.
 * - `cleared` — everything on the list is checked off. Nothing to do here but
 *   say so; the rows are still on screen above until they retire (plan D10).
 */

export interface GroceryEmptyStateProps {
  variant?: "empty" | "cleared";
  className?: string;
}

export function GroceryEmptyState({ variant = "empty", className }: GroceryEmptyStateProps) {
  const cleared = variant === "cleared";
  return (
    <EmptyState
      className={className}
      icon={<ShoppingBasket className="size-10" />}
      title={cleared ? "That's everything." : "Nothing on the list yet"}
      description={
        cleared
          ? "Everything is checked off. Checked items clear automatically after an hour, or you can clear them now."
          : "Add a recipe from your box, pull in a week from the planner, or type items above. Everything is combined and grouped by aisle."
      }
      actions={
        !cleared && (
          <div className="flex flex-wrap justify-center gap-2">
            <Button size="lg" variant="outline" nativeButton={false} render={<Link to="/household/recipes" />}>
              <BookOpenText data-icon="inline-start" aria-hidden="true" />
              Open your box
            </Button>
            <Button size="lg" variant="outline" nativeButton={false} render={<Link to="/household/plan" />}>
              <CalendarRange data-icon="inline-start" aria-hidden="true" />
              Open the planner
            </Button>
          </div>
        )
      }
    />
  );
}
