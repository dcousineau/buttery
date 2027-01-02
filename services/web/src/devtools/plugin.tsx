import { createReactPlugin } from "@tanstack/devtools-utils/react";
import { EnrichmentPanel } from "./EnrichmentPanel";
import { RecipeProtocolPanel } from "./RecipeProtocolPanel";

/**
 * Registers the two recipe panels with the TanStack Devtools shell
 * (`__root.tsx`'s `<TanStackDevtools plugins={[...]}>`).
 *
 * ── `createReactPlugin` RETURNS A PAIR OF FACTORIES, NOT PLUGINS ──────────
 * Verified against the installed `@tanstack/devtools-utils@0.7.0` types
 * (`dist/react/esm/plugin.d.ts`): the pair is `[() => TanStackDevtoolsPlugin,
 * () => TanStackDevtoolsPlugin]` — each element is a zero-arg function that
 * *produces* the `{ name, id, defaultOpen, render }` shape, not the shape
 * itself. So the pair is called once, immediately below, to pick one; it is
 * not spread straight into `plugins={[...]}`.
 *
 * ── WHY THE NO-OP HALF MATTERS ────────────────────────────────────────────
 * The real half's `render` closes over a panel, which pulls in
 * `getRecipeDebug` / `getRecipeProtocol` from `#/lib/api` — the only path allowed to reach
 * `#/server/recipe-debug`'s `createServerFn` handle (see `api.spec.md`; a
 * devtools module can't import `#/server/**` directly). The no-op half's
 * `render` is a bare `<Fragment />` that never touches `Component`, so
 * picking it by `import.meta.env.DEV` is what a production build's dead-code
 * elimination needs to drop this panel — and that server-fn reference —
 * entirely, rather than just hiding it behind a runtime flag.
 */
const [createEnrichmentPlugin, createNoOpEnrichmentPlugin] = createReactPlugin({
  name: "Enrichment",
  id: "recipe-enrichment",
  defaultOpen: false,
  Component: ({ theme }) => <EnrichmentPanel theme={theme} />,
});

const [createRecipeProtocolPlugin, createNoOpRecipeProtocolPlugin] = createReactPlugin({
  name: "Recipe Protocol",
  id: "recipe-protocol",
  defaultOpen: false,
  Component: ({ theme }) => <RecipeProtocolPanel theme={theme} />,
});

/** The recipe on screen as Buttery's tables hold it: enrichment, sidecars, the rendered layer. */
export const enrichmentPlugin = import.meta.env.DEV ? createEnrichmentPlugin() : createNoOpEnrichmentPlugin();

/** The same recipe as atproto records: group, household space, savedRecipe, public record. */
export const recipeProtocolPlugin = import.meta.env.DEV ? createRecipeProtocolPlugin() : createNoOpRecipeProtocolPlugin();
