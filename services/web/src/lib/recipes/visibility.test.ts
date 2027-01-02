import { describe, expect, it } from "vitest";
import { displayedCollectionState, displayedRecipeState, type RecipeStateInput } from "./visibility";

const draft: RecipeStateInput = { recipeVisibility: "draft", uri: null, publishState: "draft", overrides: null };
const published: RecipeStateInput = { ...draft, recipeVisibility: "public", uri: "at://did:plc:a/exchange.recipe.recipe/r1" };

describe("displayedRecipeState", () => {
  it("calls a recipe that was never written anywhere a draft", () => {
    expect(displayedRecipeState(draft)).toEqual({ visibility: "draft", edited: false, pending: false });
  });

  it("calls a recipe with a public record public, wherever the household's own record stands", () => {
    for (const publishState of ["draft", "stale", "synced", null]) {
      expect(displayedRecipeState({ ...published, publishState }).visibility).toBe("public");
    }
  });

  it("calls a recipe household-only once a space write has been owed or made", () => {
    expect(displayedRecipeState({ ...draft, publishState: "stale" })).toEqual({ visibility: "household", edited: false, pending: true });
    expect(displayedRecipeState({ ...draft, publishState: "synced" })).toEqual({ visibility: "household", edited: false, pending: false });
  });

  it("does not take the `public` label alone as a public record", () => {
    expect(displayedRecipeState({ ...published, uri: null }).visibility).toBe("draft");
    expect(displayedRecipeState({ ...published, uri: null, publishState: "synced" }).visibility).toBe("household");
  });

  it("reads a recipe outside the box, which has no household row at all", () => {
    expect(displayedRecipeState({ ...draft, publishState: null })).toEqual({ visibility: "draft", edited: false, pending: false });
    expect(displayedRecipeState({ ...published, publishState: null })).toEqual({ visibility: "public", edited: false, pending: false });
  });

  it("answers the same way for a collection", () => {
    expect(displayedCollectionState({ uri: null, publishState: "draft" })).toEqual({ visibility: "draft", pending: false });
    expect(displayedCollectionState({ uri: null, publishState: "stale" })).toEqual({ visibility: "household", pending: true });
    expect(displayedCollectionState({ uri: "at://did:plc:a/exchange.recipe.collection/b", publishState: "synced" })).toEqual({ visibility: "public", pending: false });
  });

  it("marks overrides and an owed write independently of the visibility", () => {
    expect(displayedRecipeState({ ...published, publishState: "stale", overrides: { name: "Ours" } })).toEqual({ visibility: "public", edited: true, pending: true });
    expect(displayedRecipeState({ ...published, publishState: "synced", overrides: { name: "Ours" } })).toEqual({ visibility: "public", edited: true, pending: false });
  });
});
