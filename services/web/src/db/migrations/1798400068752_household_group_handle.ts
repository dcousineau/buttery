import type { Kysely } from "kysely";

/**
 * `household.group_handle` — the full handle this household's group has, or is
 * about to be asked for. Written before the group is made when an existing
 * household is converted, so a run that stopped in between can find it again
 * (`server/household/convert.ts`). Null for a household with no group, and for one
 * whose group was named after its id.
 *
 * Unique because a handle found on the host is taken to be this household's.
 *
 * `Kysely<any>` is intentional: migrations are frozen in time and must not track
 * the evolving `DB` interface (matches the existing migrations).
 */

// oxlint-disable-next-line typescript/no-explicit-any
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema.alterTable("household").addColumn("group_handle", "text").execute();
  await db.schema.alterTable("household").addUniqueConstraint("household_group_handle_key", ["group_handle"]).execute();
}

// oxlint-disable-next-line typescript/no-explicit-any
export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.alterTable("household").dropColumn("group_handle").execute();
}
