import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * `savedRecipe#recipe` is a hand copy of `exchange.recipe.recipe`'s fields. These tests fail when
 * the vendored original changes and the copy does not.
 */

type Definition = Record<string, unknown>;
interface LexiconDocument {
  defs: Record<string, { required?: string[]; properties?: Record<string, Definition>; record?: { properties: Record<string, Definition> } }>;
}

function readLexicon(nsid: string): LexiconDocument {
  return JSON.parse(readFileSync(new URL(`../lexicons/${nsid}.json`, import.meta.url), "utf8")) as LexiconDocument;
}

const { createdAt: _createdAt, updatedAt: _updatedAt, ...original } = readLexicon("exchange.recipe.recipe").defs.main?.record?.properties ?? {};
const copyDef = readLexicon("recipes.buttery.savedRecipe").defs.recipe;
const copy = copyDef?.properties ?? {};

/** A `#local` ref means something else in another document, so the copy has to spell it out. */
function qualified(definition: Definition | undefined): Definition | undefined {
  if (typeof definition?.ref !== "string" || !definition.ref.startsWith("#")) return definition;
  return { ...definition, ref: `exchange.recipe.recipe${definition.ref}` };
}

describe("savedRecipe#recipe", () => {
  it("has every exchange.recipe.recipe property except the timestamps", () => {
    expect(Object.keys(copy).sort()).toEqual(Object.keys(original).sort());
    expect(Object.keys(copy)).toHaveLength(16);
  });

  it.each(Object.keys(original))("copies the definition of %s", (name) => {
    expect(copy[name]).toEqual(qualified(original[name]));
  });

  it("points embed and nutrition at exchange.recipe.recipe", () => {
    expect(copy.embed?.ref).toBe("exchange.recipe.recipe#imagesEmbed");
    expect(copy.nutrition?.ref).toBe("exchange.recipe.recipe#nutrition");
  });

  it("requires nothing", () => {
    expect(copyDef?.required ?? []).toEqual([]);
  });
});
