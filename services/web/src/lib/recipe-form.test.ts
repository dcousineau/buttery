import { describe, expect, it } from "vitest";
import type { RecipeRecordInput } from "#/lib/recipe-record";
import { EMPTY_FIELDS, fieldsFromRecord, recordFromFields } from "./recipe-form";
import { RECIPE_VOCAB } from "./recipe-vocab";

const DIETS = RECIPE_VOCAB.diet.slice(0, 2).map((d) => d.token) as RecipeRecordInput["suitableForDiet"];

/** Everything the form cannot show exactly. */
const RECORD: RecipeRecordInput = {
  name: "Stock",
  text: "Slow.",
  ingredients: ["bones"],
  instructions: ["Simmer."],
  keywords: ["base"],
  prepTime: "PT10M30S",
  cookTime: "PT2H",
  totalTime: "PT3H",
  recipeYield: "2 l",
  suitableForDiet: DIETS,
  nutrition: { calories: 40, proteinContent: "3.5" },
  attribution: { $type: "exchange.recipe.defs#attributionPublication", title: "Soup", author: "A. Cook", page: 12 },
};

describe("the recipe form's fields", () => {
  it("give back the record they were opened on when nothing was touched", () => {
    expect(recordFromFields(fieldsFromRecord(RECORD), RECORD)).toEqual(RECORD);
  });

  it("change only what was touched", () => {
    const record = recordFromFields({ ...fieldsFromRecord(RECORD), name: "Brown stock" }, RECORD);
    expect(record).toEqual({ ...RECORD, name: "Brown stock" });
  });

  it("redo the total when a time changes", () => {
    expect(recordFromFields({ ...fieldsFromRecord(RECORD), prep: "20" }, RECORD)).toMatchObject({ prepTime: "PT20M", cookTime: "PT2H", totalTime: "PT2H20M" });
  });

  it("clear a diet and an attribution that were cleared", () => {
    const record = recordFromFields({ ...fieldsFromRecord(RECORD), diet: "", attribution: EMPTY_FIELDS.attribution }, RECORD);
    expect(record.suitableForDiet).toBeUndefined();
    expect(record.attribution).toBeNull();
  });

  it("show the page number of a book", () => {
    expect(fieldsFromRecord(RECORD).attribution.values.page).toBe("12");
  });
});
