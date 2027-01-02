import { isDidString } from "@atproto/lex";
import collection from "./generated/recipes/buttery/collection.js";
import household from "./generated/recipes/buttery/household.js";
import savedRecipe from "./generated/recipes/buttery/savedRecipe.js";

/** Space type of a household's shared recipe box. One per group, so its key is always `self`. */
export const HOUSEHOLD_SPACE_NSID = household.$spaceType;

/** Boxed recipes. Record keys are TIDs. */
export const SAVED_RECIPE_NSID = savedRecipe.$type;

/** A household's collections. Record keys are Buttery's own collection ids. */
export const HOUSEHOLD_COLLECTION_NSID = collection.$type;

/**
 * The household space of a group: `at:space/<group did>/recipes.buttery.household/self`.
 *
 * Throws when `groupDid` is not a DID, so a handle or an empty string fails here rather than at
 * the group host.
 */
export function householdSpaceRef(groupDid: string) {
  if (!isDidString(groupDid)) throw new TypeError(`Not a DID: ${JSON.stringify(groupDid)}`);
  return household.spaceRefFor(groupDid).toString();
}
