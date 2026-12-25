import { type Kysely, sql } from "kysely";

/**
 * `recipe.visibility` becomes `draft | public`. See
 * `docs/plans/2026-12-12-spaces-and-drafts.md` §6.1.
 *
 * It now answers one question only: does this recipe have a public record? The
 * old third value, `private`, was written by the save paths but no reader ever
 * told it apart from `draft`, so every `private` row is relabelled `draft`.
 * Whether a recipe is household-only is a per-household fact and lives on
 * `household_recipe.publish_state` (next migration), not here.
 *
 * The relabel is the only row change: no row is deleted and no other column is
 * touched.
 *
 * `down` is lossy on purpose. Nothing records which drafts used to be `private`,
 * so it cannot restore them; it only lifts the constraint. `draft` was already a
 * legal value before this migration, so the rows it leaves behind are valid.
 *
 * `Kysely<any>` is intentional: migrations are frozen in time and must not track
 * the evolving `DB` interface (matches the existing migrations).
 */

// oxlint-disable-next-line typescript/no-explicit-any
export async function up(db: Kysely<any>): Promise<void> {
  await db.updateTable("recipe").set({ visibility: "draft" }).where("visibility", "=", "private").execute();
  await db.schema
    .alterTable("recipe")
    .addCheckConstraint("recipe_visibility_check", sql`visibility in ('draft', 'public')`)
    .execute();
}

// oxlint-disable-next-line typescript/no-explicit-any
export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.alterTable("recipe").dropConstraint("recipe_visibility_check").execute();
}
