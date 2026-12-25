import { type Kysely, sql } from "kysely";

/**
 * The Postgres side of a household space: which group a household is, and the
 * index and outbox for the records it owns there. See
 * `docs/plans/2026-12-12-spaces-and-drafts.md` §6.1 and D5.
 *
 * - `household_group` — the household's Atmosphere Group. A household with no
 *   row predates groups, and everything it owns is a draft.
 * - `household_recipe` / `recipe_collection` — each row is the index entry for
 *   one record. `publish_state` is where that record stands: `draft` was never
 *   written to the space, `stale` owes a write, `synced` matches the record. The
 *   collection's own `uri` / `cid` / `record_stale` are unrelated and keep
 *   describing its PUBLIC projection. Its space record key is its `id`, so it
 *   needs no `rkey` of its own here.
 * - `household_space_pending_delete` — deletes owed to the space. A `stale` row
 *   can carry an owed write, but deleting the row would lose an owed delete.
 *
 * Purely additive: existing rows take the defaults and read exactly as before.
 *
 * `Kysely<any>` is intentional: migrations are frozen in time and must not track
 * the evolving `DB` interface (matches the existing migrations).
 */

const now = sql`now()`;

// oxlint-disable-next-line typescript/no-explicit-any
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable("household_group")
    .addColumn("household_id", "text", (col) => col.primaryKey().references("household.id").onDelete("cascade"))
    .addColumn("group_did", "text", (col) => col.notNull().unique())
    .addColumn("host", "text", (col) => col.notNull()) // the group host's origin
    .addColumn("state", "text", (col) => col.notNull().defaultTo("active"))
    .addColumn("authorized_by_did", "text", (col) => col.notNull()) // the admin whose grant the group session runs on
    .addColumn("created_at", "timestamptz", (col) => col.notNull().defaultTo(now))
    .addCheckConstraint("household_group_state_check", sql`state in ('active', 'needs_reauth')`)
    .execute();

  await db.schema
    .alterTable("household_recipe")
    .addColumn("rkey", "text")
    .addColumn("record_cid", "text")
    .addColumn("publish_state", "text", (col) => col.notNull().defaultTo("draft"))
    .addColumn("overrides", "jsonb")
    .execute();
  await db.schema
    .alterTable("household_recipe")
    .addCheckConstraint("household_recipe_publish_state_check", sql`publish_state in ('draft', 'stale', 'synced')`)
    .execute();
  // Postgres treats nulls as distinct, so this binds only once an rkey is set.
  await db.schema.alterTable("household_recipe").addUniqueConstraint("household_recipe_rkey_key", ["household_id", "rkey"]).execute();
  await sql`comment on column household_recipe.overrides is ${sql.lit("recipes.buttery.savedRecipe#recipe: { name?, text?, ingredients?: string[], instructions?: string[], embed?, prepTime?, cookTime?, totalTime?, recipeYield?, keywords?: string[], nutrition?, cookingMethod?, recipeCuisine?, recipeCategory?, suitableForDiet?: string[], attribution? }")}`.execute(
    db,
  );

  await db.schema
    .alterTable("recipe_collection")
    .addColumn("space_cid", "text")
    .addColumn("publish_state", "text", (col) => col.notNull().defaultTo("draft"))
    .execute();
  await db.schema
    .alterTable("recipe_collection")
    .addCheckConstraint("recipe_collection_publish_state_check", sql`publish_state in ('draft', 'stale', 'synced')`)
    .execute();

  await db.schema
    .createTable("household_space_pending_delete")
    .addColumn("id", "text", (col) => col.primaryKey()) // app-minted ULID (server/household/ids.ts)
    .addColumn("household_id", "text", (col) => col.notNull().references("household.id").onDelete("cascade"))
    .addColumn("collection", "text", (col) => col.notNull()) // the record's NSID, not a recipe collection
    .addColumn("rkey", "text", (col) => col.notNull())
    .addColumn("created_at", "timestamptz", (col) => col.notNull().defaultTo(now))
    .addUniqueConstraint("household_space_pending_delete_record_key", ["household_id", "collection", "rkey"])
    .execute();
}

// oxlint-disable-next-line typescript/no-explicit-any
export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable("household_space_pending_delete").execute();
  // Dropping a column takes its check and unique constraints with it.
  await db.schema.alterTable("recipe_collection").dropColumn("publish_state").dropColumn("space_cid").execute();
  await db.schema.alterTable("household_recipe").dropColumn("overrides").dropColumn("publish_state").dropColumn("record_cid").dropColumn("rkey").execute();
  await db.schema.dropTable("household_group").execute();
}
