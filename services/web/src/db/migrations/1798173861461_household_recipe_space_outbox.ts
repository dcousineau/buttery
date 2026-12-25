import { type Kysely, sql } from "kysely";

/**
 * What the recipe box needs to write its records without holding a transaction
 * open across a call to the group host. See
 * `docs/plans/2026-12-12-spaces-and-drafts.md` §6.2 and `server/household/box-sync.ts`.
 *
 * - `space_revision` — bumped by every change that owes a write. A write marks the
 *   row `synced` only if the revision is still the one its record was built from.
 * - `space_image` — the photo the record in the space already references, so that
 *   writing the record again does not upload it again.
 *
 * Purely additive: existing rows take the defaults and read exactly as before.
 *
 * `Kysely<any>` is intentional: migrations are frozen in time and must not track
 * the evolving `DB` interface (matches the existing migrations).
 */

// oxlint-disable-next-line typescript/no-explicit-any
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .alterTable("household_recipe")
    .addColumn("space_revision", "integer", (col) => col.notNull().defaultTo(0))
    .addColumn("space_image", "jsonb")
    .execute();
  await sql`comment on column household_recipe.space_image is ${sql.lit("{ objectKey: string, blob: { $type: 'blob', ref: { $link: string }, mimeType: string, size: number } }")}`.execute(
    db,
  );
}

// oxlint-disable-next-line typescript/no-explicit-any
export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.alterTable("household_recipe").dropColumn("space_image").dropColumn("space_revision").execute();
}
