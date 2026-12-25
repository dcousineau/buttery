/**
 * Where a recipe or a collection stands, as one household sees it — computed here and nowhere
 * else (spaces plan §6.1, "Displayed state"). Every server reader that puts a
 * recipe on the wire goes through {@link displayedRecipeState}; every surface
 * that draws the answer goes through `ui/visibility-badge.tsx`.
 *
 * Three facts from two tables make it up. `recipe.visibility` and `recipe.uri`
 * say whether a public record exists, for everyone. `household_recipe` says
 * where THIS household's own record stands, which is why the same recipe row can
 * be a draft in one box and household-only in another.
 */

/**
 * - `draft` — only in Buttery's database.
 * - `household` — in the household space, with no public record.
 * - `public` — a record on the open network that anyone can read.
 */
export type RecipeVisibility = "draft" | "household" | "public";

/**
 * `household_recipe.publish_state` / `recipe_collection.publish_state`: `draft`
 * was never written to the space, `stale` owes it a write, `synced` matches it.
 */
export type SpacePublishState = "draft" | "stale" | "synced";

/** The part of a recipe DTO this module owns. */
export interface RecipeDisplayState {
  visibility: RecipeVisibility;
  /** The household has overrides on top of the recipe's own fields. */
  edited: boolean;
  /** A write to the household space is owed and has not landed yet. */
  pending: boolean;
}

export interface RecipeStateInput {
  /** `recipe.visibility`. */
  recipeVisibility: string | null;
  /** `recipe.uri` — a public recipe with no uri has no record to point at. */
  uri: string | null;
  /** `household_recipe.publish_state`; null when the recipe is not in the box. */
  publishState: string | null;
  /** `household_recipe.overrides`; null when there are none, or no box row. */
  overrides: unknown;
}

export function displayedRecipeState({ recipeVisibility, uri, publishState, overrides }: RecipeStateInput): RecipeDisplayState {
  return { ...stateOf(recipeVisibility === "public" && uri != null, publishState), edited: overrides != null };
}

/** The part of a collection DTO this module owns. A collection has no overrides. */
export type CollectionDisplayState = Omit<RecipeDisplayState, "edited">;

/** The same answer for a collection, from `recipe_collection.uri` (its public record) and `.publish_state`. */
export function displayedCollectionState({ uri, publishState }: Pick<RecipeStateInput, "uri" | "publishState">): CollectionDisplayState {
  return stateOf(uri != null, publishState);
}

function stateOf(isPublic: boolean, publishState: string | null): CollectionDisplayState {
  return {
    visibility: isPublic ? "public" : publishState != null && publishState !== "draft" ? "household" : "draft",
    pending: publishState === "stale",
  };
}
