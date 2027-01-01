import { SAVED_RECIPE_NSID } from "@buttery/lexicons/household";
import { mintTid } from "@buttery/pipeline-contract/tid";
import { type Kysely, sql } from "kysely";
import type { DB } from "#/db/types";
import { getDb } from "#/lib/db";
import type { HouseholdSync } from "#/lib/api/types";
import { getBlob, statBlob } from "#/lib/blob-storage";
import { readRecipeContent } from "../recipe-content";
import { collectionRecords, markCollectionsStale } from "./collection-sync";
import { HouseholdNeedsReauthError } from "./errors";
import { type GroupRef, loadHouseholdGroup } from "./group";
import { MAX_RECORD_IMAGE_BYTES, buildSavedRecipe } from "./saved-recipe";
import { type BlobJson, type OwedDelete, type OwedRecords, listOwedDeletes, oweDelete, putHouseholdRecord, settleDelete, stopsTheRest, uploadHouseholdImage } from "./space";

/**
 * Keeping the household space in step with the recipe box and its collections.
 * Every change to either has the same three steps (spaces plan §6.2):
 *
 * 1. Change Postgres and, in the same transaction, call {@link markBoxStale} or
 *    `markCollectionsStale` (`collection-sync.ts`). The `stale` row is the durable
 *    note that a write is owed.
 * 2. Once that has committed, {@link pushChanges}: build each record from its row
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
 * A household with no group owes nothing: step 1 leaves its rows as drafts and the
 * rest does nothing. AUTHORIZATION IS THE CALLER'S.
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
 * Every row of a household with a group that is not yet in the space owes it a
 * write. Locks rows in the order the app does. Cheap when there are none.
 */
export async function oweDrafts(trx: Kysely<DB>, householdId: string): Promise<void> {
  const recipes = await trx
    .selectFrom("household_recipe")
    .select("recipe_id")
    .where("household_id", "=", householdId)
    .where("publish_state", "=", "draft")
    .orderBy("recipe_id")
    .forUpdate()
    .execute();
  const collections = await trx
    .selectFrom("recipe_collection")
    .select("id")
    .where("household_id", "=", householdId)
    .where("publish_state", "=", "draft")
    .orderBy("id")
    .forUpdate()
    .execute();
  await markBoxStale(
    trx,
    recipes.map((row) => row.recipe_id),
    householdId,
  );
  await markCollectionsStale(
    trx,
    collections.map((row) => row.id),
  );
}

/** What one change owes the space. */
interface Changes {
  recipeIds?: readonly string[];
  collectionIds?: readonly string[];
  /** A record that has to go. Null when there was none. */
  gone?: OwedDelete | null;
}

/**
 * Write what a change owes now, waiting only so long for the host. Never throws:
 * whatever the outcome, the change is saved. Also starts catching up on anything
 * else the household owes.
 */
export async function pushChanges(householdId: string, { recipeIds = [], collectionIds = [], gone }: Changes): Promise<HouseholdSync> {
  // In this order, so that no collection refers to a recipe that is not there.
  return push(householdId, async (group) => {
    const recipesLanded = await writeEach(recipeIds, (id) => writeRecord(group, recipeRecords, id));
    const collectionsLanded = await writeEach(collectionIds, (id) => writeRecord(group, collectionRecords, id));
    if (gone) await settleDelete(group, gone);
    return recipesLanded && collectionsLanded;
  });
}

/** {@link pushChanges} for a change to recipes alone. */
export async function pushRecipes(householdId: string, recipeIds: readonly string[]): Promise<HouseholdSync> {
  return pushChanges(householdId, { recipeIds });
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

/**
 * {@link flushHousehold} at once, for a member who asked. Records refused before are
 * sent again too: what refused them may have changed.
 */
export function retryHousehold(householdId: string): Promise<void> {
  for (const key of refused.keys()) if (key.startsWith(`${householdId} `)) refused.delete(key);
  return flushAfterReconnect(householdId);
}

/** One round of {@link flushHousehold}, for a caller that wants to know when the host stopped it. */
export async function catchUp(householdId: string): Promise<void> {
  const group = await loadHouseholdGroup(householdId);
  if (!group) return;
  // A change that committed after the household got its group, but began before,
  // found no group then and left its row a draft.
  await getDb()
    .transaction()
    .execute((trx) => oweDrafts(trx, householdId));

  // The same order as `pushChanges`, for the same reason.
  for (const kind of [recipeRecords, collectionRecords]) {
    const owed = (await kind.list(householdId)).filter((row) => refused.get(recordKey(householdId, kind, row.id)) !== row.revision);
    await writeEach(owed.slice(0, FLUSH_LIMIT), (row) => writeRecord(group, kind, row.id));
  }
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

const recordKey = (householdId: string, kind: OwedRecords, id: string) => `${householdId} ${kind.nsid} ${id}`;
const writing = new Map<string, Promise<boolean>>();

/**
 * Bring one row's record up to date. False when it still owes a write. Two calls
 * for the same record take turns, so the second usually finds nothing left to do.
 */
async function writeRecord(group: GroupRef, kind: OwedRecords, id: string): Promise<boolean> {
  const key = recordKey(group.householdId, kind, id);
  const before = writing.get(key);
  const mine = (async () => {
    await before?.catch(() => {});
    return writeUntilCurrent(group, kind, id);
  })();
  writing.set(key, mine);
  try {
    return await mine;
  } finally {
    if (writing.get(key) === mine) writing.delete(key);
  }
}

async function writeUntilCurrent(group: GroupRef, kind: OwedRecords, id: string): Promise<boolean> {
  const { householdId } = group;
  const key = recordKey(householdId, kind, id);
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const owed = await kind.prepare(group, id);
    if (!owed) return true;
    if (owed.built.status === "invalid") {
      refused.set(key, owed.revision);
      console.error(`[household] ${kind.nsid} ${id} cannot be written to the space of ${householdId}:`, owed.built.issues);
      return false;
    }

    let cid: string;
    try {
      ({ cid } = await putHouseholdRecord(group, kind.nsid, owed.rkey, owed.built.record));
    } catch (err) {
      if (!stopsTheRest(err)) refused.set(key, owed.revision);
      throw err;
    }
    if (await owed.settle(cid)) {
      refused.delete(key);
      return true;
    }

    // The row moved on during the call, and this write may have landed on top of
    // the newer one. Owe the write again; or, if the row went, owe the delete.
    if (!(await owed.oweAgain())) {
      await settleDelete(group, await oweDelete(getDb(), householdId, kind.nsid, owed.rkey));
      return true;
    }
  }
  return false;
}

const recipeRecords: OwedRecords = {
  nsid: SAVED_RECIPE_NSID,

  async list(householdId) {
    return getDb()
      .selectFrom("household_recipe")
      .select(["recipe_id as id", "space_revision as revision"])
      .where("household_id", "=", householdId)
      .where("publish_state", "=", "stale")
      .orderBy("added_at")
      .execute();
  },

  async prepare(group, recipeId) {
    const { householdId } = group;
    const row = await readOwed(householdId, recipeId);
    if (!row) return null;

    // Read after the row: content newer than its revision is only written twice.
    const content = await readRecipeContent(getDb(), recipeId);
    if (!content) return null;
    const source = content.uri && content.cid ? { uri: content.uri, cid: content.cid } : null;
    const photo = source ? null : await spacePhoto(group, recipeId, row.space_image as SpaceImage | null);

    const thisRow = () => getDb().updateTable("household_recipe").where("household_id", "=", householdId).where("rkey", "=", row.rkey);
    return {
      rkey: row.rkey,
      revision: row.space_revision,
      built: buildSavedRecipe(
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
      ),
      settle: async (cid) => {
        const settled = await thisRow()
          .set({ publish_state: "synced", record_cid: cid, space_image: photo && JSON.stringify(photo.stored) })
          .where("space_revision", "=", row.space_revision)
          .executeTakeFirst();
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

  // A bucket that can't answer leaves the row owed; only a missing object means no photo.
  const head = await statBlob(pending.object_key);
  if (!head || head.size > MAX_RECORD_IMAGE_BYTES) return null;
  const blob = await uploadHouseholdImage(group, await getBlob(pending.object_key), pending.mime);
  return { stored: { objectKey: pending.object_key, blob }, alt: pending.alt };
}
