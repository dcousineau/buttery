import { cn } from "#/lib/utils";
import { CollectionsTree } from "./CollectionsTree";

/**
 * The desktop third column (§7) — the collections tree, docked to the left of
 * the recipe ledger inside the recipes page.
 *
 * The split view uses the collections sheet until all three columns fit.
 *
 * Collapsed state is `open`, owned by the route and persisted in a cookie
 * (`use-collections-column.ts`), and collapsing renders `display: none` rather
 * than unmounting: the tree's two queries are already observed by the route, the
 * markup is small, and a hidden subtree keeps its links out of the tab order for
 * free. The toggle lives in the ledger's filter bar and points here with
 * `aria-controls`.
 */
export function CollectionsColumn({ id, householdId, open }: { id: string; householdId: string; open: boolean }) {
  return (
    <aside id={id} className={cn("min-h-0 w-[232px] shrink-0 flex-col border-r-2 border-border bg-background", open ? "hidden @min-[60rem]/split:flex" : "hidden")}>
      <CollectionsTree householdId={householdId} />
    </aside>
  );
}
