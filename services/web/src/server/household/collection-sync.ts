import { HOUSEHOLD_COLLECTION_NSID } from "@buttery/lexicons/household";
import { type Kysely, sql } from "kysely";
import type { DB } from "#/db/types";
import { getDb } from "#/lib/db";
import { buildHouseholdCollection } from "./household-collection";
import type { OwedRecords } from "./space";

/**
 * Which records in the household space the collections owe, and what they say.
 * `box-sync.ts` writes them, and explains how. The record key is the collection's id.
 */

/**
 * Note that these collections owe the space a write, if their household has a
 * group. Call it in the transaction that makes the change.
 */
export async function markCollectionsStale(db: Kysely<DB>, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  await db
    .updateTable("recipe_collection as rc")
    .set({ publish_state: "stale", space_revision: sql`rc.space_revision + 1` })
    .where("rc.id", "in", [...ids])
    .where((eb) => eb.exists(eb.selectFrom("household_group as hg").select("hg.household_id").whereRef("hg.household_id", "=", "rc.household_id")))
    .execute();
}

export const collectionRecords: OwedRecords = {
  nsid: HOUSEHOLD_COLLECTION_NSID,

  async list(householdId) {
    return getDb()
      .selectFrom("recipe_collection")
      .select(["id", "space_revision as revision"])
      .where("household_id", "=", householdId)
      .where("publish_state", "=", "stale")
      .orderBy("updated_at")
      .execute();
  },

  async prepare({ householdId }, id) {
    const row = await getDb()
      .selectFrom("recipe_collection")
      .select(["name", "description", "created_at", "updated_at", "space_revision"])
      .where("id", "=", id)
      .where("household_id", "=", householdId)
      .where("publish_state", "=", "stale")
      .executeTakeFirst();
    if (!row) return null;

    // Read after the row: content newer than its revision is only written twice.
    const items = await getDb()
      .selectFrom("recipe_collection_entry as e")
      .innerJoin("household_recipe as hr", (join) => join.onRef("hr.household_id", "=", "e.household_id").onRef("hr.recipe_id", "=", "e.recipe_id"))
      .select(["hr.rkey as savedRecipe", "e.added_by_did as addedBy", "e.added_at as addedAt"])
      .where("e.collection_id", "=", id)
      .orderBy("e.position")
      .orderBy("e.added_at")
      .execute();

    const thisRow = () => getDb().updateTable("recipe_collection").where("id", "=", id).where("household_id", "=", householdId);
    return {
      rkey: id,
      revision: row.space_revision,
      built: buildHouseholdCollection({ name: row.name, description: row.description, items, createdAt: row.created_at, updatedAt: row.updated_at }),
      settle: async (cid) => {
        const settled = await thisRow().set({ publish_state: "synced", space_cid: cid }).where("space_revision", "=", row.space_revision).executeTakeFirst();
        return settled.numUpdatedRows > 0n;
      },
      oweAgain: async () => {
        const reowed = await thisRow()
          .set({ publish_state: "stale", space_revision: sql`space_revision + 1` })
          .executeTakeFirst();
        return reowed.numUpdatedRows > 0n;
      },
    };
  },
};
