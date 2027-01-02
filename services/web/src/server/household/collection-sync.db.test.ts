import { sql } from "kysely";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GroupHostError, GroupSessionLostError } from "#/lib/atproto/group-host-errors";
import { ulid } from "./ids";

/**
 * Collections and the records they stand for in the household space, against a real
 * Postgres and a fake group host that keeps records in a map.
 * `scripts/e2e-collections.mjs` runs the same flows against the real host, and
 * `collections.db.test.ts` covers the rows and the public copy.
 *
 * Skips without a database, like every `*.db.test.ts`.
 */

const NSID = "recipes.buttery.collection";
const SAVED_RECIPE = "recipes.buttery.savedRecipe";
const CID = "bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm";

type CollectionRecord = { name: string; description?: string; items: { savedRecipe: string; addedBy: string }[]; updatedAt: string };

const host = vi.hoisted(() => ({
  /** `<group did>/<collection>/<rkey>` → record. */
  records: new Map<string, unknown>(),
  /** The collection of every put and delete the host took, in order. */
  log: [] as string[],
  /** Thrown by every call while set. */
  down: null as Error | null,
  puts: 0,
  /** Runs while a put to a collection record is on its way, before the host has it. */
  duringPut: null as null | (() => Promise<unknown>),
}));

vi.mock("#/lib/atproto/group-host", () => ({
  callAsGroup: async (did: string, method: string, { input }: { input: Record<string, string> & { record?: unknown } }) => {
    if (host.down) throw host.down;
    const key = `${did}/${input.collection}/${input.rkey}`;
    if (method === "com.atproto.space.deleteRecord") {
      host.log.push(`delete ${input.collection}`);
      return host.records.delete(key);
    }
    if (method !== "com.atproto.space.putRecord") throw new Error(`unexpected ${method}`);
    if (input.collection === "recipes.buttery.collection") {
      const during = host.duringPut;
      host.duringPut = null;
      await during?.();
    }
    host.log.push(`put ${input.collection}`);
    host.records.set(key, input.record);
    return { cid: `cid-${++host.puts}` };
  },
}));

async function connectOrSkip() {
  const skip = (reason: string) => {
    process.stderr.write(`\nSKIPPING collection sync DB tests — ${reason}.\nRun them against the local dev stack with \`pnpm test:db\`.\n\n`);
    return null;
  };
  if (!process.env.DATABASE_URL) return skip("DATABASE_URL is not set");
  const db = (await import("#/lib/db")).getDb();
  try {
    await Promise.race([
      sql`select space_revision from recipe_collection limit 0`.execute(db),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timed out after 5s")), 5_000).unref?.()),
    ]);
    return db;
  } catch (error) {
    await db.destroy().catch(() => {});
    return skip(`no reachable migrated database (${error instanceof Error ? error.message : String(error)})`);
  }
}

const db = await connectOrSkip();

const RUN = ulid().toLowerCase();
const ANN = `did:test:col-ann-${RUN}`;
const BEA = `did:test:col-bea-${RUN}`;
const [PIE, STEW, RICE] = ["pie", "stew", "rice"].map((name) => `col-${name}-${RUN}`);
const RECIPES = [PIE, STEW, RICE];

describe.skipIf(!db)("collections and the household space", () => {
  let collections: typeof import("../collections");
  let box: typeof import("../household-recipes");
  let sync: typeof import("./box-sync");
  let hh: string;
  let groupDid: string;

  async function clean(): Promise<void> {
    await db!.deleteFrom("household").where("created_by_did", "=", ANN).execute();
    await db!.deleteFrom("recipe").where("id", "in", RECIPES).execute();
  }

  const giveGroup = () => db!.insertInto("household_group").values({ household_id: hh, group_did: groupDid, host: "http://fake.host", authorized_by_did: ANN }).execute();

  beforeEach(async () => {
    collections = await import("../collections");
    box = await import("../household-recipes");
    sync = await import("./box-sync");
    await clean();
    Object.assign(host, { down: null, duringPut: null });
    host.records.clear();
    // A household of its own per test, so no catch-up rest carries over.
    hh = ulid();
    groupDid = `did:plc:${ulid()
      .toLowerCase()
      .replaceAll(/[0189]/g, "a")
      .slice(0, 24)}`;
    await db!.insertInto("household").values({ id: hh, name: "Collection kitchen", created_by_did: ANN }).execute();
    await db!
      .insertInto("household_member")
      .values([
        { household_id: hh, did: ANN, role: "owner", invited_by_did: null },
        { household_id: hh, did: BEA, role: "member", invited_by_did: ANN },
      ])
      .execute();
    await db!
      .insertInto("recipe")
      .values(
        RECIPES.map((id) => ({
          id,
          origin: "sync",
          visibility: "public",
          name: id,
          did: "did:plc:ewvi7nxzyoun6zhxrhs64oiz",
          rkey: id,
          uri: `at://did:plc:ewvi7nxzyoun6zhxrhs64oiz/exchange.recipe.recipe/${id}`,
          cid: CID,
        })),
      )
      .execute();
  });

  afterAll(async () => {
    if (!db) return;
    await sync?.flushHousehold(hh);
    await clean();
  });

  /** A household with a group and all three recipes in its box. */
  async function kitchen(): Promise<void> {
    await giveGroup();
    for (const id of RECIPES) await box.boxPublicRecipe(db!, ANN, hh, id);
    await sync.flushHousehold(hh);
    host.log.length = 0;
  }
  async function make(name = "Weeknights"): Promise<string> {
    return (await collections.insertCollection(db!, ANN, hh, { name })).collection.id;
  }
  const file = (collectionId: string, recipeIds: string[], did = ANN) => collections.fileRecipesIntoCollection(db!, did, hh, { collectionId, recipeIds });
  const row = (id: string) => db!.selectFrom("recipe_collection").selectAll().where("id", "=", id).executeTakeFirst();
  const recordOf = (id: string) => host.records.get(`${groupDid}/${NSID}/${id}`) as CollectionRecord | undefined;
  const owedDeletes = () => db!.selectFrom("household_space_pending_delete").select(["collection", "rkey"]).where("household_id", "=", hh).execute();
  async function keyOf(recipeId: string): Promise<string | null> {
    return (await db!.selectFrom("household_recipe").select("rkey").where("household_id", "=", hh).where("recipe_id", "=", recipeId).executeTakeFirst())?.rkey ?? null;
  }
  const keysOf = (recipeIds: string[]) => Promise.all(recipeIds.map(keyOf));
  const keysIn = (id: string) => recordOf(id)?.items.map((item) => item.savedRecipe);

  it("writes a new collection under its own id", async () => {
    await kitchen();
    const { collection, household } = await collections.insertCollection(db!, ANN, hh, { name: "Weeknights", description: "Quick" });
    expect(household).toBe("synced");
    expect(collection).toMatchObject({ visibility: "household", pending: false, uri: null });
    expect(recordOf(collection.id)).toMatchObject({ $type: NSID, name: "Weeknights", description: "Quick", items: [] });
    expect(await row(collection.id)).toMatchObject({ publish_state: "synced", space_cid: `cid-${host.puts}`, rkey: null });
  });

  it("follows every edit: file, reorder, rename, unfile", async () => {
    await kitchen();
    const id = await make();
    expect(await file(id, [PIE, STEW], BEA)).toEqual({ ok: true, added: [PIE, STEW], stale: false, household: "synced" });
    expect(keysIn(id)).toEqual(await keysOf([PIE, STEW]));
    expect(recordOf(id)!.items[0].addedBy).toBe(BEA);

    expect(await collections.orderCollectionRecipes(db!, hh, { collectionId: id, orderedRecipeIds: [STEW, PIE] })).toEqual({ reordered: true, stale: false, household: "synced" });
    expect(keysIn(id)).toEqual(await keysOf([STEW, PIE]));

    expect(await collections.patchCollection(db!, hh, { collectionId: id, name: "Sundays", description: "Slow" })).toEqual({ updated: true, stale: false, household: "synced" });
    expect(recordOf(id)).toMatchObject({ name: "Sundays", description: "Slow" });

    expect(await collections.unfileRecipeFromCollection(db!, hh, { collectionId: id, recipeId: STEW })).toEqual({ removed: true, stale: false, household: "synced" });
    expect(keysIn(id)).toEqual(await keysOf([PIE]));
    expect([...host.records.keys()].filter((key) => key.includes(NSID))).toHaveLength(1);
  });

  it("does not write for the list order, which is in no record", async () => {
    await kitchen();
    const [a, b] = [await make("A"), await make("B")];
    host.log.length = 0;
    await collections.orderCollections(db!, hh, { orderedIds: [b, a] });
    await sync.flushHousehold(hh);
    expect(host.log).toEqual([]);
  });

  it("deletes the record of a deleted collection, and leaves the recipes'", async () => {
    await kitchen();
    const id = await make();
    await file(id, [PIE]);
    expect(await collections.removeCollection(db!, BEA, hh, { collectionId: id })).toEqual({ ok: true, deleted: true, household: "synced" });
    expect(recordOf(id)).toBeUndefined();
    expect(host.records.size).toBe(RECIPES.length);
    expect(await owedDeletes()).toEqual([]);
  });

  it("saves what the host cannot take, and makes the write later", async () => {
    await kitchen();
    const id = await make();
    host.down = new GroupHostError(0, "Unreachable", "down");
    expect(await file(id, [PIE])).toMatchObject({ ok: true, household: "pending" });
    expect(await collections.patchCollection(db!, hh, { collectionId: id, name: "Sundays" })).toMatchObject({ updated: true, household: "pending" });
    expect((await collections.readCollections(db!, ANN, hh))[0]).toMatchObject({ name: "Sundays", recipeIds: [PIE], visibility: "household", pending: true });
    expect(recordOf(id)).toMatchObject({ name: "Weeknights", items: [] });

    host.down = null;
    await sync.flushAfterReconnect(hh);
    expect(recordOf(id)).toMatchObject({ name: "Sundays", items: [{ savedRecipe: await keyOf(PIE) }] });
    expect((await collections.readCollections(db!, ANN, hh))[0]).toMatchObject({ pending: false });
  });

  it("owes a delete the host cannot take, and makes it later", async () => {
    await kitchen();
    const id = await make();
    host.down = new GroupHostError(503, "Unavailable", "down");
    expect(await collections.removeCollection(db!, ANN, hh, { collectionId: id })).toMatchObject({ deleted: true, household: "pending" });
    expect(await owedDeletes()).toEqual([{ collection: NSID, rkey: id }]);

    host.down = null;
    await sync.flushAfterReconnect(hh);
    expect(recordOf(id)).toBeUndefined();
    expect(await owedDeletes()).toEqual([]);
  });

  it("keeps a change made while the account needs reconnecting", async () => {
    await kitchen();
    const id = await make();
    host.down = new GroupSessionLostError(401, "invalid_token", "lapsed");
    expect(await collections.patchCollection(db!, hh, { collectionId: id, name: "Kept" })).toEqual({ updated: true, stale: false, household: "needs_reauth" });
    expect(await row(id)).toMatchObject({ name: "Kept", publish_state: "stale" });

    host.down = null;
    await sync.flushAfterReconnect(hh);
    expect(recordOf(id)).toMatchObject({ name: "Kept" });
  });

  it("asks nothing of a host for a household without a group", async () => {
    host.down = new Error("no call expected");
    await box.boxPublicRecipe(db!, ANN, hh, PIE);
    const { collection, household } = await collections.insertCollection(db!, ANN, hh, { name: "Weeknights" });
    expect(household).toBe("none");
    expect(collection).toMatchObject({ visibility: "draft", pending: false });
    expect(await file(collection.id, [PIE])).toMatchObject({ ok: true, household: "none" });
    expect(await row(collection.id)).toMatchObject({ publish_state: "draft", space_revision: 0, space_cid: null });
    expect(await keyOf(PIE)).toBeNull();
    expect(await collections.removeCollection(db!, ANN, hh, { collectionId: collection.id })).toMatchObject({ deleted: true, household: "none" });
    expect(await owedDeletes()).toEqual([]);
  });

  it("saves the drafts a collection refers to first, whichever edit comes along", async () => {
    // Made before the household had a group, so neither has ever been written.
    for (const id of RECIPES) await box.boxPublicRecipe(db!, ANN, hh, id);
    const old = await make("Old");
    await file(old, [PIE]);
    await giveGroup();

    expect(await collections.patchCollection(db!, hh, { collectionId: old, name: "Older" })).toMatchObject({ household: "synced" });
    await sync.flushHousehold(hh);
    expect(await keyOf(PIE)).toEqual(expect.any(String));
    expect(keysIn(old)).toEqual([await keyOf(PIE)]);
    expect(host.records.has(`${groupDid}/${SAVED_RECIPE}/${await keyOf(PIE)}`)).toBe(true);

    // The catch-up owes the household every draft left over from before its group.
    expect(await keyOf(RICE)).toEqual(expect.any(String));
    expect(host.records.has(`${groupDid}/${SAVED_RECIPE}/${await keyOf(RICE)}`)).toBe(true);
  });

  it("saves a draft a collection refers to in the same push, before the collection", async () => {
    for (const id of RECIPES) await box.boxPublicRecipe(db!, ANN, hh, id);
    const old = await make("Old");
    await giveGroup();

    host.log.length = 0;
    expect(await file(old, [STEW])).toMatchObject({ household: "synced" });
    expect(host.log.slice(0, 2)).toEqual([`put ${SAVED_RECIPE}`, `put ${NSID}`]);
    expect(keysIn(old)).toEqual(await keysOf([STEW]));
  });

  it("takes a recipe that leaves the box off its collections before deleting its record", async () => {
    await kitchen();
    const [a, b] = [await make("A"), await make("B")];
    await file(a, [PIE, STEW]);
    await file(b, [STEW]);
    const before = (await row(a))!.updated_at;
    host.log.length = 0;
    expect(await box.unboxRecipe(db!, hh, STEW)).toMatchObject({ household: "synced" });
    expect(host.log).toEqual([`put ${NSID}`, `put ${NSID}`, `delete ${SAVED_RECIPE}`]);
    expect(keysIn(a)).toEqual([await keyOf(PIE)]);
    expect(keysIn(b)).toEqual([]);
    expect((await row(a))!.updated_at.getTime()).toBeGreaterThan(before.getTime());
  });

  it("does not touch the record when the collection is published", async () => {
    await kitchen();
    const id = await make();
    await file(id, [PIE]);
    const record = recordOf(id);
    // What publishing stamps. The public copy is a different record.
    await db!
      .updateTable("recipe_collection")
      .set({
        published_by_did: ANN,
        rkey: "3lbpublic",
        uri: `at://${ANN}/exchange.recipe.collection/3lbpublic`,
        cid: CID,
        rev: "1",
        published_at: sql`now()`,
        record_created_at: sql`now()`,
      })
      .where("id", "=", id)
      .execute();
    await sync.flushHousehold(hh);
    expect(recordOf(id)).toBe(record);
    expect((await collections.readCollections(db!, ANN, hh))[0]).toMatchObject({ visibility: "public", pending: false });
  });

  describe("two members at once", () => {
    it("lands every edit, in Postgres and in the record", async () => {
      await kitchen();
      for (let round = 0; round < 8; round++) {
        const id = await make(`Round ${round}`);
        await file(id, [RICE]);
        const results = await Promise.all([
          file(id, [PIE], ANN),
          file(id, [STEW], BEA),
          collections.patchCollection(db!, hh, { collectionId: id, name: `Renamed ${round}` }),
          collections.patchCollection(db!, hh, { collectionId: id, description: "Described" }),
          collections.unfileRecipeFromCollection(db!, hh, { collectionId: id, recipeId: RICE }),
        ]);
        for (const result of results) expect(result).toMatchObject({ household: "synced" });

        const entries = await db!.selectFrom("recipe_collection_entry").select(["recipe_id", "position"]).where("collection_id", "=", id).orderBy("position").execute();
        expect(entries.map((entry) => entry.position)).toEqual([0, 1]);
        expect(entries.map((entry) => entry.recipe_id).sort()).toEqual([PIE, STEW].sort());
        expect(recordOf(id)).toMatchObject({ name: `Renamed ${round}`, description: "Described" });
        expect(keysIn(id)).toEqual(await keysOf(entries.map((entry) => entry.recipe_id)));
        expect(await row(id)).toMatchObject({ publish_state: "synced" });
      }
    });

    it("makes the second wait for the first, and build on it", async () => {
      await kitchen();
      const id = await make();
      let second: ReturnType<typeof file> | undefined;
      let landed = false;
      await db!.transaction().execute(async (trx) => {
        // The first member's edit, held open part-way.
        await trx.updateTable("recipe_collection").set({ name: "First" }).where("id", "=", id).execute();
        second = file(id, [PIE], BEA).finally(() => (landed = true));
        await new Promise((resolve) => setTimeout(resolve, 200));
        expect(landed).toBe(false);
      });
      await second;
      expect(recordOf(id)).toMatchObject({ name: "First", items: [{ savedRecipe: await keyOf(PIE) }] });
    });

    it("writes again when the collection changed while a write was on its way", async () => {
      await kitchen();
      const id = await make();
      let other: Promise<unknown> | undefined;
      host.duringPut = async () => {
        // Not awaited: its own write waits for the one this holds up.
        other = file(id, [PIE], BEA);
        await vi.waitFor(async () => expect(await db!.selectFrom("recipe_collection_entry").select("recipe_id").where("collection_id", "=", id).execute()).toHaveLength(1));
      };
      expect(await collections.patchCollection(db!, hh, { collectionId: id, name: "Sundays" })).toMatchObject({ household: "synced" });
      await other;
      expect(recordOf(id)).toMatchObject({ name: "Sundays", items: [{ savedRecipe: await keyOf(PIE) }] });
      expect(await row(id)).toMatchObject({ publish_state: "synced" });
    });

    it("leaves no record behind when the collection is deleted during the write", async () => {
      await kitchen();
      const id = await make();
      host.duringPut = () => db!.deleteFrom("recipe_collection").where("id", "=", id).execute();
      await collections.patchCollection(db!, hh, { collectionId: id, name: "Gone" });
      expect(recordOf(id)).toBeUndefined();
      expect(await owedDeletes()).toEqual([]);
    });

    it("never refers to a recipe that left the box while it was being filed", async () => {
      await kitchen();
      const ids = [await make("A"), await make("B"), await make("C")];
      for (let round = 0; round < 8; round++) {
        await box.boxPublicRecipe(db!, ANN, hh, STEW);
        // Filing may lose the race, and then says so. Nothing else may fail.
        const [gone, order, ...filed] = await Promise.allSettled([
          box.unboxRecipe(db!, hh, STEW),
          collections.orderCollections(db!, hh, { orderedIds: [...ids].reverse() }),
          ...ids.map((id) => file(id, [STEW], BEA)),
        ]);
        expect([gone.status, order.status]).toEqual(["fulfilled", "fulfilled"]);
        for (const result of filed) if (result.status === "rejected") expect(String(result.reason)).toMatch(/box/);
        await sync.flushHousehold(hh);
        expect(ids.map(keysIn)).toEqual([[], [], []]);
      }
    });
  });
});
