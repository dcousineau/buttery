import { jsonToLex } from "@atproto/lex";
import { SAVED_RECIPE_NSID } from "@buttery/lexicons/household";
import { type RecordIssue, validateSavedRecipe } from "@buttery/lexicons/validate";
import type { RecipeRecordInput } from "#/lib/recipe-record";
import type { BlobJson } from "./space";

/**
 * Build the `recipes.buttery.savedRecipe` record for one boxed recipe. Pure.
 *
 * Which parts it has says what the recipe is: a `source` alone is a public recipe,
 * a `source` and a `recipe` is one the household has edited, and a `recipe` alone
 * is the household's own.
 */

/** The lexicon's limit. Buttery accepts larger photos; those stay out of the record. */
export const MAX_RECORD_IMAGE_BYTES = 1_000_000;

export interface SavedRecipeFacts {
  /** The public record this recipe is, when it has one. */
  source: { uri: string; cid: string } | null;
  /** The whole recipe. Used only when there is no `source`. */
  recipe: RecipeRecordInput;
  /** The household's own photo of it. Used only when there is no `source`. */
  image: { blob: BlobJson; alt: string | null } | null;
  /** The fields the household has changed on a public recipe. */
  overrides: unknown;
  note: string | null;
  favorite: boolean;
  addedBy: string;
  addedAt: Date;
}

export type SavedRecipeBuild = { status: "ok"; record: Record<string, unknown> } | { status: "invalid"; issues: RecordIssue[] };

/** The record as JSON, ready to send, or why the lexicon refuses it. */
export function buildSavedRecipe(facts: SavedRecipeFacts, now: Date): SavedRecipeBuild {
  const recipe = facts.source ? (facts.overrides ?? undefined) : wholeRecipe(facts);
  // Through JSON, which is how it is sent, to drop the absent fields.
  const record = JSON.parse(
    JSON.stringify({
      $type: SAVED_RECIPE_NSID,
      source: facts.source ? { uri: facts.source.uri, cid: facts.source.cid } : undefined,
      recipe,
      note: facts.note ?? undefined,
      favorite: facts.favorite,
      addedBy: facts.addedBy,
      createdAt: facts.addedAt.toISOString(),
      updatedAt: now.toISOString(),
    }),
  ) as Record<string, unknown>;

  const checked = validateSavedRecipe(jsonToLex(record as Parameters<typeof jsonToLex>[0]));
  return checked.status === "ok" ? { status: "ok", record } : checked;
}

function wholeRecipe({ recipe, image }: SavedRecipeFacts): Record<string, unknown> {
  return {
    ...recipe,
    text: recipe.text || undefined,
    embed: image ? { $type: "exchange.recipe.recipe#imagesEmbed", images: [{ alt: image.alt ?? "", image: image.blob }] } : undefined,
  };
}
