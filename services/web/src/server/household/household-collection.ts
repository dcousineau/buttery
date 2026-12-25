import { HOUSEHOLD_COLLECTION_NSID } from "@buttery/lexicons/household";
import { validateHouseholdCollection } from "@buttery/lexicons/validate";
import type { RecordBuild } from "./space";

/**
 * Build the `recipes.buttery.collection` record for one collection. Pure.
 *
 * Not to be confused with `lib/atproto/collection-writes.ts`, which builds the
 * public `exchange.recipe.collection` a member may also publish. This one refers
 * to recipes by the key of their savedRecipe record in the same space, so it can
 * hold recipes that are not public.
 */

export interface HouseholdCollectionFacts {
  name: string;
  description: string | null;
  /** In order. `savedRecipe` is null for a recipe with no record key, which the lexicon refuses. */
  items: { savedRecipe: string | null; addedBy: string; addedAt: Date }[];
  createdAt: Date;
  updatedAt: Date;
}

/** The record as JSON, ready to send, or why the lexicon refuses it. */
export function buildHouseholdCollection(facts: HouseholdCollectionFacts): RecordBuild {
  const record = {
    $type: HOUSEHOLD_COLLECTION_NSID,
    name: facts.name,
    ...(facts.description ? { description: facts.description } : {}),
    items: facts.items.map(({ savedRecipe, addedBy, addedAt }) => ({ savedRecipe, addedBy, addedAt: addedAt.toISOString() })),
    createdAt: facts.createdAt.toISOString(),
    updatedAt: facts.updatedAt.toISOString(),
  };
  const checked = validateHouseholdCollection(record);
  return checked.status === "ok" ? { status: "ok", record } : checked;
}
