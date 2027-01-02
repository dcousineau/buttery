import type { Kysely } from "kysely";
import type { Main as RecipeRecord } from "@buttery/lexicons/exchange/recipe/recipe";
import type { DB } from "#/db/types";
import type { RecipeRecordInput } from "#/lib/recipe-record";
import { tokenForSlug } from "#/lib/recipe-vocab";

/**
 * Read a stored recipe back into the record shape it was saved from. The record
 * on a person's PDS, the one in a household's space and the edit form all start
 * here.
 *
 * AUTHORIZATION IS THE CALLER'S: this reads any recipe it is given an id for.
 */
export interface RecipeContent {
  record: RecipeRecordInput;
  /** The record's frozen `createdAt` if this row ever carried one, else when the row came into being. */
  createdAt: string | null;
  /** The public record, once there is one. */
  uri: string | null;
  cid: string | null;
  /** The web page it credits, if its attribution is a website. */
  sourceUrl: string | null;
}

export async function readRecipeContent(db: Kysely<DB>, recipeId: string): Promise<RecipeContent | null> {
  const row = await db.selectFrom("recipe").selectAll().where("id", "=", recipeId).executeTakeFirst();
  if (!row) return null;

  const [ingredients, instructions, keywords, attribution] = await Promise.all([
    db.selectFrom("recipe_ingredient").select("text").where("recipe_id", "=", recipeId).orderBy("ordinal").execute(),
    db.selectFrom("recipe_instruction").select("text").where("recipe_id", "=", recipeId).orderBy("ordinal").execute(),
    db.selectFrom("recipe_keyword").select("keyword").where("recipe_id", "=", recipeId).execute(),
    db.selectFrom("recipe_attribution").selectAll().where("recipe_id", "=", recipeId).executeTakeFirst(),
  ]);

  const record: RecipeRecordInput = {
    name: row.name,
    text: row.description ?? "",
    ingredients: ingredients.map((r) => r.text),
    instructions: instructions.map((r) => r.text),
    keywords: keywords.length ? keywords.map((r) => r.keyword) : undefined,
    recipeYield: row.recipe_yield ?? undefined,
    prepTime: row.prep_time ?? undefined,
    cookTime: row.cook_time ?? undefined,
    totalTime: row.total_time ?? undefined,
    cookingMethod: tokenForSlug("cooking_method", row.cooking_method) ?? undefined,
    recipeCuisine: tokenForSlug("cuisine", row.recipe_cuisine) ?? undefined,
    recipeCategory: tokenForSlug("category", row.recipe_category) ?? undefined,
    suitableForDiet: row.suitable_for_diet?.length ? (row.suitable_for_diet.map((s) => tokenForSlug("diet", s)).filter(Boolean) as RecipeRecord["suitableForDiet"]) : undefined,
    attribution: (attribution?.raw as RecipeRecord["attribution"]) ?? undefined,
    nutrition:
      row.calories != null || row.fat_content != null || row.protein_content != null || row.carbohydrate_content != null
        ? {
            calories: row.calories ?? undefined,
            fatContent: row.fat_content ?? undefined,
            proteinContent: row.protein_content ?? undefined,
            carbohydrateContent: row.carbohydrate_content ?? undefined,
          }
        : undefined,
  };

  return {
    record,
    createdAt: (row.record_created_at ?? row.indexed_at)?.toISOString() ?? null,
    uri: row.uri,
    cid: row.cid,
    sourceUrl: attribution?.kind === "website" ? attribution.url : null,
  };
}
