import { SAVED_RECIPE_NSID } from "@buttery/lexicons/household";
import { mintTid } from "@buttery/pipeline-contract/tid";
import { type Kysely, sql } from "kysely";
import type { DB } from "#/db/types";
import { getDb } from "#/lib/db";
import type { HouseholdSync } from "#/lib/api/types";
import { getBlob, headBlob } from "#/lib/blob-storage";
import { readRecipeContent } from "../recipe-content";
import { HouseholdNeedsReauthError } from "./errors";
import { type GroupRef, loadHouseholdGroup } from "./group";
import { MAX_RECORD_IMAGE_BYTES, buildSavedRecipe } from "./saved-recipe";
import { type BlobJson, type OwedDelete, listOwedDeletes, oweDelete, putHouseholdRecord, settleDelete, stopsTheRest, uploadHouseholdImage } from "./space";

/**
 * Keeping the household space in step with the recipe box. Every change to the box
 * has the same three steps (spaces plan §6.2):
 *
 * 1. Change Postgres and, in the same transaction, call {@link markBoxStale}. The
 *    `stale` row is the durable note that a write is owed.
 * 2. Once that has committed, {@link pushRecipes}: build each record from its row
 *    and write it as the household's group.
 * 3. Mark the row `synced`, unless it changed again in the meantime.
 *
 * Step 2 failing costs nothing but time. The change is already saved, the row
 * stays `stale`, and {@link flushHousehold} tries again on a later request.
 *
 * No transaction is open during a host call. What orders two writers instead is
 * `space_revision`: each change bumps it, and a write whose revision has moved on
 * did not carry the latest content, so it is made again.
 *
 * A household with no group owes nothing: `markBoxStale` leaves its rows as drafts
 * and the rest does nothing. AUTHORIZATION IS THE CALLER'S.
 */

/** How long a request waits for the host before answering "pending". */
const PATIENCE_MS = 8_000;
/** How long a household's background catch-up rests after the host could not be used. */
const REST_MS = 30_000;
/** Writes one catch-up makes at most. The next request takes the rest. */
const FLUSH_LIMIT = 200;
const CONCURRENCY = 4;
/** Times one write is made again because its row changed while it was on its way. */
const ATTEMPTS = 3;

/**
 * Note that these boxed recipes owe the space a write, in every household with a
 * group that holds them, or only in `householdId`. Gives each a record key the
 * first time. Call it in the transaction that makes the change.
 */
export async function markBoxStale(db: Kysely<DB>, recipeIds: readonly string[], householdId?: string): Promise<void> {
  if (recipeIds.length === 0) return;
  const tids = recipeIds.map(() => mintTid());
  await db
    .updateTable("household_recipe as hr")
    .from(sql<{ recipe_id: string; tid: string }>`unnest(${recipeIds as string[]}::text[], ${tids}::text[])`.as<"owed">(sql`owed(recipe_id, tid)`))
    .set({ publish_state: "stale", space_revision: sql`hr.space_revision + 1`, rkey: sql`coalesce(hr.rkey, owed.tid)` })
    .whereRef("hr.recipe_id", "=", "owed.recipe_id")
    .where((eb) => eb.exists(eb.selectFrom("household_group as hg").select("hg.household_id").whereRef("hg.household_id", "=", "hr.household_id")))
    .$if(householdId !== undefined, (qb) => qb.where("hr.household_id", "=", householdId as string))
    .execute();
}

/**
 * Write these recipes' records now, waiting only so long for the host. Never
 * throws: whatever the outcome, the change is saved. Also starts catching up on
 * anything else the household owes.
 */
export async function pushRecipes(householdId: string, recipeIds: readonly string[]): Promise<HouseholdSync> {
  return push(householdId, (group) => writeEach(recipeIds, (recipeId) => writeRecipe(group, recipeId)));
}

/** {@link pushRecipes} for one record that has to go. Null when there was none. */
export async function pushDelete(householdId: string, owed: OwedDelete | null): Promise<HouseholdSync> {
  return push(householdId, async (group) => {
    if (owed) await settleDelete(group, owed);
    return true;
  });
}

async function push(householdId: string, write: (group: GroupRef) => Promise<boolean>): Promise<HouseholdSync> {
  const work = (async (): Promise<HouseholdSync> => {
    const group = await loadHouseholdGroup(householdId);
    if (!group) return "none";
    const landed = await write(group);
    void flushHousehold(householdId);
    return landed ? "synced" : "pending";
  })().catch((err: unknown): HouseholdSync => {
    console.error(`[household] a write to the space of ${householdId} is still owed:`, err);
    return err instanceof HouseholdNeedsReauthError ? "needs_reauth" : "pending";
  });

  let timer: NodeJS.Timeout | undefined;
  const outOfPatience = new Promise<HouseholdSync>((resolve) => {
    timer = setTimeout(() => resolve("pending"), PATIENCE_MS);
  });
  return Promise.race([work, outOfPatience]).finally(() => clearTimeout(timer));
}

const flushing = new Map<string, Promise<void>>();
const restingUntil = new Map<string, number>();
/** Rows whose record was refused, by the revision refused, so they are not sent again unchanged. */
const refused = new Map<string, number>();

/**
 * Make the writes this household still owes, up to a limit. One runs at a time per
 * household and process, and none for a while after the host could not be used.
 * Never throws; callers need not wait for it.
 */
export function flushHousehold(householdId: string): Promise<void> {
  const running = flushing.get(householdId);
  if (running) return running;
  if ((restingUntil.get(householdId) ?? 0) > Date.now()) return Promise.resolve();

  const run = catchUp(householdId)
    .catch((err: unknown) => {
      restingUntil.set(householdId, Date.now() + REST_MS);
      console.error(`[household] could not catch up the space of ${householdId}:`, err);
    })
    .finally(() => flushing.delete(householdId));
  flushing.set(householdId, run);
  return run;
}

/** {@link flushHousehold} for a household whose account was just reconnected. */
export function flushAfterReconnect(householdId: string): Promise<void> {
  restingUntil.delete(householdId);
  return flushHousehold(householdId);
}

async function catchUp(householdId: string): Promise<void> {
  const group = await loadHouseholdGroup(householdId);
  if (!group) return;

  const rows = await getDb()
    .selectFrom("household_recipe")
    .select(["recipe_id", "space_revision"])
    .where("household_id", "=", householdId)
    .where("publish_state", "=", "stale")
    .orderBy("added_at")
    .execute();
  const owed = rows.filter((row) => refused.get(rowKey(householdId, row.recipe_id)) !== row.space_revision).slice(0, FLUSH_LIMIT);
  await writeEach(
    owed.map((row) => row.recipe_id),
    (recipeId) => writeRecipe(group, recipeId),
  );
  await writeEach(await listOwedDeletes(householdId, FLUSH_LIMIT), async (gone) => {
    await settleDelete(group, gone);
    return true;
  });
}

/**
 * A few at a time. One refused record does not hold up the others, but a failure
 * that would meet them all ends the run and is thrown. True when all were written.
 */
async function writeEach<T>(items: readonly T[], write: (item: T) => Promise<boolean>): Promise<boolean> {
  let next = 0;
  let allWritten = true;
  let stop: { err: unknown } | undefined;
  const worker = async (): Promise<void> => {
    while (!stop && next < items.length) {
      const item = items[next++];
      try {
        if (!(await write(item))) allWritten = false;
      } catch (err) {
        allWritten = false;
        if (stopsTheRest(err)) stop ??= { err };
        else console.error("[household] the space did not take a record:", err);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker));
  if (stop) throw stop.err;
  return allWritten;
}

const rowKey = (householdId: string, recipeId: string) => `${householdId} ${recipeId}`;
const writing = new Map<string, Promise<boolean>>();

/**
 * Bring one recipe's record up to date. False when it still owes a write. Two calls
 * for the same recipe take turns, so the second usually finds nothing left to do.
 */
async function writeRecipe(group: GroupRef, recipeId: string): Promise<boolean> {
  const key = rowKey(group.householdId, recipeId);
  const before = writing.get(key);
  const mine = (async () => {
    await before?.catch(() => {});
    return writeUntilCurrent(group, recipeId);
  })();
  writing.set(key, mine);
  try {
    return await mine;
  } finally {
    if (writing.get(key) === mine) writing.delete(key);
  }
}

async function writeUntilCurrent(group: GroupRef, recipeId: string): Promise<boolean> {
  const { householdId } = group;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const row = await readOwed(householdId, recipeId);
    if (!row) return true;

    // Read after the row: content newer than its revision is only written twice.
    const content = await readRecipeContent(getDb(), recipeId);
    if (!content) return true;
    const source = content.uri && content.cid ? { uri: content.uri, cid: content.cid } : null;
    const photo = source ? null : await spacePhoto(group, recipeId, row.space_image as SpaceImage | null);
    const built = buildSavedRecipe(
      {
        source,
        recipe: content.record,
        image: photo && { blob: photo.stored.blob, alt: photo.alt },
        overrides: row.overrides,
        note: row.note,
        favorite: row.favorite,
        addedBy: row.added_by_did,
        addedAt: row.added_at,
      },
      new Date(),
    );
    if (built.status === "invalid") {
      refused.set(rowKey(householdId, recipeId), row.space_revision);
      console.error(`[household] recipe ${recipeId} cannot be written to the space of ${householdId}:`, built.issues);
      return false;
    }

    let cid: string;
    try {
      ({ cid } = await putHouseholdRecord(group, SAVED_RECIPE_NSID, row.rkey, built.record));
    } catch (err) {
      if (!stopsTheRest(err)) refused.set(rowKey(householdId, recipeId), row.space_revision);
      throw err;
    }

    const settled = await getDb()
      .updateTable("household_recipe")
      .set({ publish_state: "synced", record_cid: cid, space_image: photo && JSON.stringify(photo.stored) })
      .where("household_id", "=", householdId)
      .where("rkey", "=", row.rkey)
      .where("space_revision", "=", row.space_revision)
      .executeTakeFirst();
    if (settled.numUpdatedRows > 0n) {
      refused.delete(rowKey(householdId, recipeId));
      return true;
    }

    // The row moved on during the call, and this write may have landed on top of
    // the newer one. Owe the write again; or, if the row went, owe the delete.
    const reowed = await getDb()
      .updateTable("household_recipe")
      .set({ publish_state: "stale", space_revision: sql`space_revision + 1` })
      .where("household_id", "=", householdId)
      .where("rkey", "=", row.rkey)
      .executeTakeFirst();
    if (reowed.numUpdatedRows === 0n) {
      await settleDelete(group, await oweDelete(getDb(), householdId, SAVED_RECIPE_NSID, row.rkey));
      return true;
    }
  }
  return false;
}

/** The box row and its note, if it owes a write. */
async function readOwed(householdId: string, recipeId: string) {
  const row = await getDb()
    .selectFrom("household_recipe as hr")
    .leftJoin("household_recipe_note as hrn", (join) => join.onRef("hrn.household_id", "=", "hr.household_id").onRef("hrn.recipe_id", "=", "hr.recipe_id"))
    .select(["hr.rkey", "hr.space_revision", "hr.space_image", "hr.overrides", "hr.favorite", "hr.added_by_did", "hr.added_at", "hrn.body as note"])
    .where("hr.household_id", "=", householdId)
    .where("hr.recipe_id", "=", recipeId)
    .where("hr.publish_state", "=", "stale")
    .executeTakeFirst();
  // `markBoxStale` never leaves a stale row without its key; this tells the types.
  return row?.rkey ? { ...row, rkey: row.rkey } : null;
}

/** `household_recipe.space_image`: the photo the record already refers to. */
interface SpaceImage {
  objectKey: string;
  blob: BlobJson;
}

/**
 * The recipe's photo as a blob in the household's repo, uploaded unless the record
 * already refers to it. Buttery's own copy keeps serving the pages.
 *
 * Null when there is no photo, or it is over the lexicon's size limit: the record
 * then goes without one, since the recipe matters more.
 */
async function spacePhoto(group: GroupRef, recipeId: string, inSpace: SpaceImage | null): Promise<{ stored: SpaceImage; alt: string | null } | null> {
  const pending = await getDb().selectFrom("recipe_pending_image").select(["object_key", "mime", "alt"]).where("recipe_id", "=", recipeId).executeTakeFirst();
  if (!pending) return null;
  if (inSpace?.objectKey === pending.object_key) return { stored: inSpace, alt: pending.alt };

  const head = await headBlob(pending.object_key);
  if (!head || head.size > MAX_RECORD_IMAGE_BYTES) return null;
  const blob = await uploadHouseholdImage(group, await getBlob(pending.object_key), pending.mime);
  return { stored: { objectKey: pending.object_key, blob }, alt: pending.alt };
}
