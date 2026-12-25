import { jsonToLex } from "@atproto/lex";
import { describe, expect, it } from "vitest";
import { validateHouseholdCollection, validateSavedRecipe } from "./validate.ts";

const NOW = "2026-12-12T00:00:00.000Z";
const CID = "bafyreifrkdbnkvfjujntdaeigolnrjj3srrs53tfixjhmacclps72qlov4";
const DID = "did:plc:abc234abc234abc234abc234";
const SOURCE = { uri: `at://${DID}/exchange.recipe.recipe/3mabcdefghij2`, cid: CID };
const RECIPE = { name: "Toast", ingredients: ["bread"], instructions: ["Toast the bread."] };

const saved = (fields: object) => ({ $type: "recipes.buttery.savedRecipe", createdAt: NOW, updatedAt: NOW, ...fields });
const collection = (fields: object) => ({ $type: "recipes.buttery.collection", name: "Weeknights", updatedAt: NOW, ...fields });

/** Paths of the issues, or `null` when the record is valid. */
const refusedAt = (result: ReturnType<typeof validateSavedRecipe> | ReturnType<typeof validateHouseholdCollection>) =>
  result.status === "ok" ? null : result.issues.map((issue) => issue.path);

describe("validateSavedRecipe", () => {
  it.each([
    ["a link", { source: SOURCE }],
    ["a link with a note, a favourite and who added it", { source: SOURCE, note: "Double it", favorite: true, addedBy: DID }],
    ["a link with one override", { source: SOURCE, recipe: { name: "Our toast" } }],
    ["a household-only recipe", { recipe: RECIPE }],
    ["a household-only recipe with empty lists", { recipe: { name: "Untitled", ingredients: [], instructions: [] } }],
  ])("accepts %s", (_label, fields) => {
    const record = saved(fields);
    expect(validateSavedRecipe(record)).toEqual({ status: "ok", record });
  });

  it("accepts an image blob lifted from JSON", () => {
    const image = { $type: "blob", ref: { $link: "bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku" }, mimeType: "image/png", size: 100 };
    const record = saved({ recipe: { ...RECIPE, embed: { images: [{ alt: "Toast", image }] } } });
    expect(refusedAt(validateSavedRecipe(jsonToLex(record)))).toBeNull();
  });

  it.each([
    ["neither source nor recipe", {}],
    ["both present but undefined", { source: undefined, recipe: undefined }],
  ])("refuses %s", (_label, fields) => {
    expect(validateSavedRecipe(saved(fields))).toEqual({
      status: "invalid",
      issues: [{ path: "", message: "A saved recipe needs a source, a recipe, or both" }],
    });
  });

  it("reports every field missing from a recipe with no source", () => {
    expect(refusedAt(validateSavedRecipe(saved({ recipe: {} })))).toEqual(["recipe.name", "recipe.ingredients", "recipe.instructions"]);
  });

  it.each(["name", "ingredients", "instructions"] as const)("refuses a recipe with no source and no %s", (field) => {
    const { [field]: _dropped, ...recipe } = RECIPE;
    expect(refusedAt(validateSavedRecipe(saved({ recipe })))).toEqual([`recipe.${field}`]);
  });

  it.each([
    ["an over-long step", { recipe: { ...RECIPE, instructions: ["x".repeat(1001)] } }, "recipe.instructions.0"],
    ["a source that is not an at-uri", { source: { uri: "https://example.com", cid: CID } }, "source.uri"],
    ["a source with no cid", { source: { uri: SOURCE.uri } }, "source"],
    ["an addedBy that is not a DID", { source: SOURCE, addedBy: "cook.test" }, "addedBy"],
    ["an over-long note", { source: SOURCE, note: "x".repeat(10_001) }, "note"],
    ["a bad timestamp", { source: SOURCE, updatedAt: "yesterday" }, "updatedAt"],
  ])("refuses %s", (_label, fields, path) => {
    expect(refusedAt(validateSavedRecipe(saved(fields)))).toEqual([path]);
  });

  it.each([null, "toast", [], { ...saved({ source: SOURCE }), $type: "exchange.recipe.recipe" }])("refuses something that is not a savedRecipe: %j", (value) => {
    expect(validateSavedRecipe(value).status).toBe("invalid");
  });
});

describe("validateHouseholdCollection", () => {
  it("accepts an ordered list of record keys", () => {
    const record = collection({
      description: "Fast ones",
      createdAt: NOW,
      items: [{ savedRecipe: "3mabcdefghij2", addedBy: DID, addedAt: NOW }, { savedRecipe: "3mabcdefghik2" }],
    });
    expect(validateHouseholdCollection(record)).toEqual({ status: "ok", record });
  });

  it.each([
    ["no name", { name: undefined }, "name"],
    ["an over-long name", { name: "x".repeat(101) }, "name"],
    ["an item that is not a record key", { items: [{ savedRecipe: "not/a/key" }] }, "items.0.savedRecipe"],
    ["too many items", { items: Array.from({ length: 2001 }, () => ({ savedRecipe: "3mabcdefghij2" })) }, "items"],
  ])("refuses %s", (_label, fields, path) => {
    expect(refusedAt(validateHouseholdCollection(collection(fields)))).toEqual([path]);
  });
});
