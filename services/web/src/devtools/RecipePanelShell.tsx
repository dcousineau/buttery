import type { ReactNode } from "react";
import { useMatch } from "@tanstack/react-router";

/**
 * What both recipe devtools panels share: the theme wrapper, and finding the
 * recipe on screen.
 *
 * The devtools shell renders inside the router tree (`__root.tsx`), so
 * `useMatch({ from, shouldThrow: false })` answers "is `/household/recipes/$id`
 * active?" without an event bus.
 */
export function RecipePanelShell({ theme, children }: { theme: "light" | "dark"; children: (recipeId: string) => ReactNode }) {
  const recipeId = useMatch({
    from: "/household/recipes/$id",
    shouldThrow: false,
    select: (match) => match.params.id,
  });

  return (
    // The app's light/dark variables already cascade into the devtools portal.
    // Forcing `dark` covers the devtools shell being dark over a light page;
    // there is no `.light` block to force the other way.
    <div className={theme === "dark" ? "dark h-full overflow-auto bg-background p-3 text-foreground" : "h-full overflow-auto bg-background p-3 text-foreground"}>
      {recipeId ? children(recipeId) : <p className="m-0 text-sm text-muted-foreground">Open a recipe to inspect it — no `/household/recipes/$id` route is active.</p>}
    </div>
  );
}
