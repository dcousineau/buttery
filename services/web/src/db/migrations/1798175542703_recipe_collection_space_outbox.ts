import type { Kysely } from "kysely";

/**
 * `recipe_collection.space_revision`, the counter `household_recipe` already has:
 * bumped by every change that owes the household space a write, so that a write
 * marks the row `synced` only if its record was built from the latest content. See
 * `docs/plans/2026-12-12-spaces-and-drafts.md` §6.2 and `server/household/box-sync.ts`.
 *
 * Purely additive: existing rows take the default and read exactly as before.
 *
 * `Kysely<any>` is intentional: migrations are frozen in time and must not track
 * the evolving `DB` interface (matches the existing migrations).
 */

// oxlint-disable-next-line typescript/no-explicit-any
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .alterTable("recipe_collection")
    .addColumn("space_revision", "integer", (col) => col.notNull().defaultTo(0))
    .execute();
}

// oxlint-disable-next-line typescript/no-explicit-any
export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.alterTable("recipe_collection").dropColumn("space_revision").execute();
}
