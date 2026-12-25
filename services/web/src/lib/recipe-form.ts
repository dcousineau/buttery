import type { RecipeRecordInput } from "#/lib/recipe-record";
import { type AttributionState, EMPTY_ATTRIBUTION, attributionToState, buildAttribution } from "#/lib/recipe-attribution";
import { slugForToken, tokenForSlug } from "#/lib/recipe-vocab";

/**
 * The recipe form's fields, and the way between them and a record. The form shows
 * less than a record can hold — whole minutes, one diet, no total time — so an
 * edit starts from the record it was opened on, and a field nobody touched keeps
 * exactly what that record said.
 */
export interface RecipeFields {
  name: string;
  text: string;
  ingredients: string[];
  instructions: string[];
  keywords: string[];
  /** Whole minutes, as typed. */
  prep: string;
  cook: string;
  recipeYield: string;
  /** Vocabulary slugs, "" for none. */
  cuisine: string;
  category: string;
  method: string;
  diet: string;
  calories: string;
  protein: string;
  fat: string;
  carbs: string;
  attribution: AttributionState;
}

export const EMPTY_FIELDS: RecipeFields = {
  name: "",
  text: "",
  ingredients: [""],
  instructions: [""],
  keywords: [],
  prep: "",
  cook: "",
  recipeYield: "",
  cuisine: "",
  category: "",
  method: "",
  diet: "",
  calories: "",
  protein: "",
  fat: "",
  carbs: "",
  attribution: EMPTY_ATTRIBUTION,
};

export function minutesToIso(min: string): string | undefined {
  const n = Number.parseInt(min, 10);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  const h = Math.floor(n / 60);
  const m = n % 60;
  return `PT${h ? `${h}H` : ""}${m ? `${m}M` : ""}`;
}

/** ISO-8601 duration → whole-minute string for the number field. */
export function isoToMinutes(iso: string | undefined): string {
  if (!iso) return "";
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?)?$/i.exec(iso.trim());
  if (!m) return "";
  const mins = Number(m[1] ?? 0) * 24 * 60 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
  return mins > 0 ? String(mins) : "";
}

export function fieldsFromRecord(record: RecipeRecordInput): RecipeFields {
  const text = (value: string | number | undefined) => (value == null ? "" : String(value));
  return {
    name: record.name,
    text: record.text,
    ingredients: record.ingredients.length ? [...record.ingredients] : [""],
    instructions: record.instructions.length ? [...record.instructions] : [""],
    keywords: [...(record.keywords ?? [])],
    prep: isoToMinutes(record.prepTime),
    cook: isoToMinutes(record.cookTime),
    recipeYield: record.recipeYield ?? "",
    cuisine: slugForToken("cuisine", record.recipeCuisine) ?? "",
    category: slugForToken("category", record.recipeCategory) ?? "",
    method: slugForToken("cooking_method", record.cookingMethod) ?? "",
    diet: slugForToken("diet", record.suitableForDiet?.[0]) ?? "",
    calories: text(record.nutrition?.calories),
    protein: text(record.nutrition?.proteinContent),
    fat: text(record.nutrition?.fatContent),
    carbs: text(record.nutrition?.carbohydrateContent),
    attribution: attributionToState(record.attribution),
  };
}

/** The record these fields describe. `base` is the one an edit was opened on. */
export function recordFromFields(fields: RecipeFields, base?: RecipeRecordInput): RecipeRecordInput {
  const { calories, protein, fat, carbs } = fields;
  const record: RecipeRecordInput = {
    name: fields.name.trim(),
    text: fields.text.trim(),
    ingredients: fields.ingredients.filter((l) => l.trim()),
    instructions: fields.instructions.filter((l) => l.trim()),
    keywords: fields.keywords.length ? fields.keywords : undefined,
    prepTime: minutesToIso(fields.prep),
    cookTime: minutesToIso(fields.cook),
    recipeYield: fields.recipeYield.trim() || undefined,
    cookingMethod: tokenForSlug("cooking_method", fields.method) ?? undefined,
    recipeCuisine: tokenForSlug("cuisine", fields.cuisine) ?? undefined,
    recipeCategory: tokenForSlug("category", fields.category) ?? undefined,
    suitableForDiet: fields.diet ? ([tokenForSlug("diet", fields.diet)].filter(Boolean) as RecipeRecordInput["suitableForDiet"]) : undefined,
    nutrition:
      calories || protein || fat || carbs
        ? {
            calories: calories ? Number.parseInt(calories, 10) : undefined,
            fatContent: fat || undefined,
            proteinContent: protein || undefined,
            carbohydrateContent: carbs || undefined,
          }
        : undefined,
    attribution: buildAttribution(fields.attribution) as RecipeRecordInput["attribution"],
  };
  if (!base) return record;

  const before = fieldsFromRecord(base);
  if (fields.prep === before.prep) record.prepTime = base.prepTime;
  if (fields.cook === before.cook) record.cookTime = base.cookTime;
  if (base.totalTime) {
    const retimed = fields.prep !== before.prep || fields.cook !== before.cook;
    record.totalTime = retimed ? minutesToIso(String(Number(fields.prep || 0) + Number(fields.cook || 0))) : base.totalTime;
  }
  if (fields.diet === before.diet) record.suitableForDiet = base.suitableForDiet;
  if (JSON.stringify(fields.attribution) === JSON.stringify(before.attribution)) record.attribution = base.attribution;
  return record;
}
