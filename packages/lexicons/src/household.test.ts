import { describe, expect, it } from "vitest";
import household from "./generated/recipes/buttery/household.js";
import { HOUSEHOLD_COLLECTION_NSID, HOUSEHOLD_SPACE_NSID, householdSpaceRef, SAVED_RECIPE_NSID } from "./household.ts";

describe("household space", () => {
  it("names the space type and its two collections", () => {
    expect(HOUSEHOLD_SPACE_NSID).toBe("recipes.buttery.household");
    expect(SAVED_RECIPE_NSID).toBe("recipes.buttery.savedRecipe");
    expect(HOUSEHOLD_COLLECTION_NSID).toBe("recipes.buttery.collection");
  });

  it("declares exactly those collections in the space lexicon", () => {
    expect(household.collections.map((schema) => schema.$type)).toEqual([SAVED_RECIPE_NSID, HOUSEHOLD_COLLECTION_NSID]);
  });

  it("builds the space ref for a group", () => {
    expect(householdSpaceRef("did:plc:abc234abc234abc234abc234")).toBe("at:space/did:plc:abc234abc234abc234abc234/recipes.buttery.household/self");
  });

  it.each(["", "home.household.test", "at://did:plc:abc234abc234abc234abc234"])("refuses %j as a group DID", (value) => {
    expect(() => householdSpaceRef(value)).toThrow(TypeError);
  });
});
