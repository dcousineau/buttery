import * as collectionLex from "./generated/recipes/buttery/collection.js";
import * as savedRecipeLex from "./generated/recipes/buttery/savedRecipe.js";

/**
 * The gate for records Buttery writes to a household space.
 *
 * The group host does not know the `recipes.buttery.*` lexicons and stores whatever it is sent
 * (`validationStatus: "unknown"`), so a record that skips these functions is not checked at all.
 *
 * Pure and isomorphic. Records read back as JSON must go through `jsonToLex` first, or a valid
 * image blob is reported as invalid (see `lexicons/PATCHES.md`, "Read path").
 */

/** One reason a record was refused, addressed by dotted record path (empty for the record itself). */
export interface RecordIssue {
  path: string;
  message: string;
}

export type RecordValidation<T> = { status: "ok"; record: T } | { status: "invalid"; issues: RecordIssue[] };

/** What a household-only recipe needs, having no public recipe to take it from. */
const REQUIRED_WITHOUT_SOURCE = ["name", "ingredients", "instructions"] as const;

type LexiconResult<T> = { success: true; value: T } | { success: false; reason: { issues: readonly { path: readonly PropertyKey[]; message: string }[] } };

function fromLexicon<T>(result: LexiconResult<T>): RecordValidation<T> {
  if (result.success) return { status: "ok", record: result.value };
  return {
    status: "invalid",
    issues: result.reason.issues.map((issue) => ({ path: issue.path.map(String).join("."), message: issue.message })),
  };
}

/**
 * Validate a whole `recipes.buttery.savedRecipe` record, `$type` included.
 *
 * On top of the lexicon: a boxed recipe has a `source`, a `recipe`, or both, and one with no
 * `source` carries a name, ingredients and instructions of its own. "Carries" means the property
 * is present; an empty list is allowed, as it is in `exchange.recipe.recipe`.
 */
export function validateSavedRecipe(record: unknown): RecordValidation<savedRecipeLex.Main> {
  const checked = fromLexicon(savedRecipeLex.$safeValidate(record));
  if (checked.status === "invalid") return checked;

  const { source, recipe } = checked.record;
  if (source) return checked;
  if (!recipe) return { status: "invalid", issues: [{ path: "", message: "A saved recipe needs a source, a recipe, or both" }] };

  const missing = REQUIRED_WITHOUT_SOURCE.filter((field) => recipe[field] === undefined);
  if (missing.length === 0) return checked;
  return {
    status: "invalid",
    issues: missing.map((field) => ({ path: `recipe.${field}`, message: `A saved recipe with no source needs its own ${field}` })),
  };
}

/** Validate a whole `recipes.buttery.collection` record, `$type` included. The lexicon is the only rule. */
export function validateHouseholdCollection(record: unknown): RecordValidation<collectionLex.Main> {
  return fromLexicon(collectionLex.$safeValidate(record));
}
