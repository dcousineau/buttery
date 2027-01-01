import { sql } from "kysely";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GroupHostError, GroupSessionLostError } from "#/lib/atproto/group-host-errors";
import { ulid } from "./ids";

/**
 * The recipe box and the records it stands for, against a real Postgres and a fake
 * group host that keeps records in a map. `scripts/e2e-recipe-box.mjs` runs the
 * same flows against the real host.
 *
 * Skips without a database, like every `*.db.test.ts`.
 */

const NSID = "recipes.buttery.savedRecipe";
const CID = "bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm";
const PHOTO_CID = "bafkreibme22gw2h7y2h7tg2fhqotaqjucnbc24deqo72b6mkl2egezxhvy";

type SavedRecipe = { source?: { uri: string; cid: string }; recipe?: Record<string, unknown>; note?: string; favorite: boolean };

const host = vi.hoisted(() => ({
  /** `<group did>/<collection>/<rkey>` → record. */
  records: new Map<string, unknown>(),
  /** Thrown by every call while set. */
  down: null as Error | null,
  puts: 0,
  uploads: 0,
  /** Runs while a put is on its way, before the host has it. */
  duringPut: null as null | (() => Promise<unknown>),
}));
const pds = vi.hoisted(() => ({ create: vi.fn() }));
const bucket = vi.hoisted(() => ({ size: 69 }));

vi.mock("#/lib/atproto/group-host", () => ({
  callAsGroup: async (did: string, method: string, { input }: { input: Record<string, string> & { record?: unknown } }) => {
    if (host.down) throw host.down;
    const key = `${did}/${input.collection}/${input.rkey}`;
    if (method === "com.atproto.space.deleteRecord") return host.records.delete(key);
    if (method !== "com.atproto.space.putRecord") throw new Error(`unexpected ${method}`);
    const during = host.duringPut;
    host.duringPut = null;
    await during?.();
    host.records.set(key, input.record);
    return { cid: `cid-${++host.puts}` };
  },
  fetchAsGroup: () => {
    if (host.down) return Promise.reject(host.down);
    host.uploads++;
    return Promise.resolve(Response.json({ blob: { $type: "blob", ref: { $link: PHOTO_CID }, mimeType: "image/png", size: 69 } }));
  },
}));
vi.mock("#/lib/atproto/recipe-writes", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createRecipe: pds.create,
  uploadRecipeImage: async () => ({ $type: "blob", ref: (await import("@atproto/lex")).parseCid(PHOTO_CID), mimeType: "image/png", size: 69 }),
}));
vi.mock("#/lib/blob-storage", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  headBlob: () => Promise.resolve({ size: bucket.size, mime: "image/png" }),
  statBlob: () => Promise.resolve({ size: bucket.size, mime: "image/png" }),
  getBlob: () => Promise.resolve(new Uint8Array([1])),
  deleteBlob: () => Promise.resolve(),
  presignDownload: (key: string) => Promise.resolve(`https://bucket.test/${key}`),
}));
vi.mock("#/lib/posthog-server", async (importOriginal) => ({ ...(await importOriginal<object>()), isAtprotoPublishEnabled: () => Promise.resolve(true) }));
vi.mock("../enrichment-queue", () => ({ enqueueEnrich: () => Promise.resolve() }));

// Only the transport half of a server function is faked, as in `import-authz.test.ts`.
vi.mock("@tanstack/react-start", async (importOriginal) => {
  type Validator = (data: unknown) => unknown;
  const builder = (validator: Validator | null) => ({
    validator: (v: Validator) => builder(v),
    handler: (fn: (ctx: { data: unknown }) => unknown) => (opts?: { data?: unknown }) => Promise.resolve().then(() => fn({ data: validator ? validator(opts?.data) : opts?.data })),
  });
  return { ...(await importOriginal<object>()), createServerFn: () => builder(null) };
});
const active = vi.hoisted(() => ({ did: "", householdId: "" }));
vi.mock("../recipe-context", () => ({ activeContext: () => Promise.resolve({ ...active }) }));

async function connectOrSkip() {
  const skip = (reason: string) => {
    process.stderr.write(`\nSKIPPING recipe box sync DB tests — ${reason}.\nRun them against the local dev stack with \`pnpm test:db\`.\n\n`);
    return null;
  };
  if (!process.env.DATABASE_URL) return skip("DATABASE_URL is not set");
  const db = (await import("#/lib/db")).getDb();
  try {
    await Promise.race([
      sql`select space_revision from household_recipe limit 0`.execute(db),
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
const ANN = `did:test:box-ann-${RUN}`;
const PUBLIC = `01TESTBOXPUBLIC${RUN.slice(-10)}`;
const PUBLIC_URI = `at://did:plc:ewvi7nxzyoun6zhxrhs64oiz/exchange.recipe.recipe/${PUBLIC}`;

const RECORD = {
  name: "Gran's toast",
  text: "Plain.",
  ingredients: ["bread"],
  instructions: ["Toast it."],
  attribution: { $type: "exchange.recipe.defs#attributionPerson" as const, name: "Gran" },
};

describe.skipIf(!db)("the recipe box and its space", () => {
  let box: typeof import("../household-recipes");
  let write: typeof import("../recipes-write");
  let sync: typeof import("./box-sync");
  let hh: string;
  let groupDid: string;
  const made: string[] = [];

  async function clean(): Promise<void> {
    await db!
      .deleteFrom("recipe_import_session")
      .where("household_id", "in", (eb) => eb.selectFrom("household").select("id").where("created_by_did", "=", ANN))
      .execute();
    await db!.deleteFrom("household").where("created_by_did", "=", ANN).execute();
    await db!
      .deleteFrom("recipe")
      .where("id", "in", [PUBLIC, ...made])
      .execute();
    await db!.deleteFrom("atproto_collection_recipe").where("did", "=", ANN).execute();
    await db!.deleteFrom("atproto_repo").where("did", "=", ANN).execute();
  }

  /** A household of its own per test, so no catch-up rest carries over. */
  async function household({ withGroup }: { withGroup: boolean }): Promise<void> {
    hh = ulid();
    groupDid = `did:plc:${ulid()
      .toLowerCase()
      .replaceAll(/[0189]/g, "a")
      .slice(0, 24)}`;
    await db!.insertInto("household").values({ id: hh, name: "Box kitchen", created_by_did: ANN }).execute();
    await db!.insertInto("household_member").values({ household_id: hh, did: ANN, role: "owner", invited_by_did: null }).execute();
    if (withGroup) await db!.insertInto("household_group").values({ household_id: hh, group_did: groupDid, host: "http://fake.host", authorized_by_did: ANN }).execute();
    Object.assign(active, { did: ANN, householdId: hh });
  }

  beforeEach(async () => {
    box = await import("../household-recipes");
    write = await import("../recipes-write");
    sync = await import("./box-sync");
    await clean();
    host.records.clear();
    host.down = null;
    host.duringPut = null;
    host.uploads = 0;
    bucket.size = 69;
    pds.create.mockReset().mockResolvedValue({ uri: `at://${ANN}/exchange.recipe.recipe/x`, cid: CID, rev: "1" });
    await household({ withGroup: true });
    await db!
      .insertInto("recipe")
      .values({ id: PUBLIC, origin: "sync", visibility: "public", name: "Public pie", did: "did:plc:ewvi7nxzyoun6zhxrhs64oiz", rkey: PUBLIC, uri: PUBLIC_URI, cid: CID })
      .execute();
  });

  afterAll(async () => {
    if (!db) return;
    await sync?.flushHousehold(hh);
    await clean();
  });

  const row = (recipeId: string) => db!.selectFrom("household_recipe").selectAll().where("household_id", "=", hh).where("recipe_id", "=", recipeId).executeTakeFirst();
  const owedDeletes = () => db!.selectFrom("household_space_pending_delete").select(["collection", "rkey"]).where("household_id", "=", hh).execute();
  async function recordOf(recipeId: string): Promise<SavedRecipe | undefined> {
    return host.records.get(`${groupDid}/${NSID}/${(await row(recipeId))?.rkey}`) as SavedRecipe | undefined;
  }
  const save = () => box.boxPublicRecipe(db!, ANN, hh, PUBLIC);
  async function create(extra: object = {}): Promise<string> {
    const result = await write.saveRecipe({ data: { record: RECORD, publish: false, ...extra } });
    if (result.status !== "ok") throw new Error(result.status);
    made.push(result.recipeId);
    return result.recipeId;
  }

  it("saves a public recipe as a link to it", async () => {
    expect(await save()).toEqual({ household: "synced" });
    expect(await recordOf(PUBLIC)).toMatchObject({ $type: NSID, source: { uri: PUBLIC_URI, cid: CID }, favorite: false, addedBy: ANN });
    expect(await recordOf(PUBLIC)).not.toHaveProperty("recipe");
    expect(await row(PUBLIC)).toMatchObject({ publish_state: "synced", record_cid: `cid-${host.puts}` });
  });

  it("keeps one record, under one key, through a favourite and a note", async () => {
    await save();
    const { rkey } = (await row(PUBLIC))!;
    expect(await box.flipFavorite(db!, hh, PUBLIC)).toEqual({ favorite: true, household: "synced" });
    expect(await box.writeSharedNote(db!, ANN, hh, PUBLIC, "Less salt")).toMatchObject({ note: { body: "Less salt" }, household: "synced" });
    expect((await row(PUBLIC))!.rkey).toBe(rkey);
    expect(host.records.size).toBe(1);
    expect(await recordOf(PUBLIC)).toMatchObject({ note: "Less salt", favorite: true });

    await box.writeSharedNote(db!, ANN, hh, PUBLIC, "");
    expect(await recordOf(PUBLIC)).not.toHaveProperty("note");
  });

  it("deletes the record of a recipe that leaves the box", async () => {
    await save();
    expect(await box.unboxRecipe(db!, hh, PUBLIC)).toMatchObject({ household: "synced" });
    expect(host.records.size).toBe(0);
    expect(await owedDeletes()).toEqual([]);
  });

  it("saves a change the host cannot take, and makes the write later", async () => {
    host.down = new GroupHostError(0, "Unreachable", "down");
    expect(await save()).toEqual({ household: "pending" });
    expect(await box.flipFavorite(db!, hh, PUBLIC)).toEqual({ favorite: true, household: "pending" });
    expect(await row(PUBLIC)).toMatchObject({ publish_state: "stale", favorite: true, record_cid: null });
    expect(host.records.size).toBe(0);

    host.down = null;
    await sync.flushAfterReconnect(hh);
    expect(await row(PUBLIC)).toMatchObject({ publish_state: "synced" });
    expect(await recordOf(PUBLIC)).toMatchObject({ favorite: true });
  });

  it("owes a delete the host cannot take, and makes it later", async () => {
    await save();
    host.down = new GroupHostError(503, "Unavailable", "down");
    expect(await box.unboxRecipe(db!, hh, PUBLIC)).toMatchObject({ household: "pending" });
    expect(await row(PUBLIC)).toBeUndefined();
    expect(await owedDeletes()).toHaveLength(1);
    expect(host.records.size).toBe(1);

    host.down = null;
    await sync.flushAfterReconnect(hh);
    expect(host.records.size).toBe(0);
    expect(await owedDeletes()).toEqual([]);
  });

  it("gives a recipe that comes back a new record", async () => {
    await save();
    const before = (await row(PUBLIC))!.rkey;
    await box.unboxRecipe(db!, hh, PUBLIC);
    await save();
    expect((await row(PUBLIC))!.rkey).not.toBe(before);
    expect(host.records.size).toBe(1);
  });

  it("carries earlier owed writes along with the next one", async () => {
    host.down = new GroupHostError(500, "Internal", "down");
    const mine = await create();
    host.down = null;
    await save();
    await sync.flushHousehold(hh);
    expect(await row(mine)).toMatchObject({ publish_state: "synced" });
    expect(host.records.size).toBe(2);
  });

  it("writes again when the recipe changed during the write", async () => {
    host.duringPut = async () => {
      // Not awaited: its own write waits for the one this holds up.
      void box.flipFavorite(db!, hh, PUBLIC);
      await vi.waitFor(async () => expect((await row(PUBLIC))!.favorite).toBe(true));
    };
    expect(await save()).toEqual({ household: "synced" });
    await sync.flushHousehold(hh);
    expect(await recordOf(PUBLIC)).toMatchObject({ favorite: true });
    expect(await row(PUBLIC)).toMatchObject({ publish_state: "synced" });
  });

  it("leaves no record behind when the recipe is removed during the write", async () => {
    host.duringPut = () => db!.deleteFrom("household_recipe").where("household_id", "=", hh).execute();
    await save();
    expect(host.records.size).toBe(0);
    expect(await owedDeletes()).toEqual([]);
  });

  it("keeps a change made while the account needs reconnecting", async () => {
    await save();
    host.down = new GroupSessionLostError(401, "invalid_token", "lapsed");
    expect(await box.writeSharedNote(db!, ANN, hh, PUBLIC, "Kept")).toMatchObject({ note: { body: "Kept" }, household: "needs_reauth" });
    expect(await row(PUBLIC)).toMatchObject({ publish_state: "stale" });
    expect(await db!.selectFrom("household_group").select("state").where("household_id", "=", hh).executeTakeFirst()).toEqual({ state: "needs_reauth" });

    host.down = null;
    await sync.flushAfterReconnect(hh);
    expect(await recordOf(PUBLIC)).toMatchObject({ note: "Kept" });
  });

  it("does not let one refused record hold up the others", async () => {
    await db!.updateTable("recipe").set({ cid: "not-a-cid" }).where("id", "=", PUBLIC).execute();
    expect(await save()).toEqual({ household: "pending" });
    const mine = await create();
    await sync.flushHousehold(hh);
    expect(await row(mine)).toMatchObject({ publish_state: "synced" });
    expect(await row(PUBLIC)).toMatchObject({ publish_state: "stale" });
  });

  it("asks nothing of a host for a household without a group", async () => {
    await household({ withGroup: false });
    host.down = new Error("no call expected");
    expect(await save()).toEqual({ household: "none" });
    expect(await box.flipFavorite(db!, hh, PUBLIC)).toEqual({ favorite: true, household: "none" });
    expect(await row(PUBLIC)).toMatchObject({ publish_state: "draft", rkey: null });
    const mine = await create();
    expect(await row(mine)).toMatchObject({ publish_state: "draft", rkey: null });
    expect(await box.unboxRecipe(db!, hh, PUBLIC)).toMatchObject({ household: "none" });
    expect(await owedDeletes()).toEqual([]);
  });

  describe("a household recipe", () => {
    const image = { uploadId: ulid(), alt: "Toast" };

    it("is held whole in the space, photo included", async () => {
      const id = await create({ image });
      expect(await recordOf(id)).toMatchObject({
        recipe: { name: "Gran's toast", ingredients: ["bread"], embed: { images: [{ alt: "Toast", image: { ref: { $link: PHOTO_CID } } }] } },
      });
      expect(await recordOf(id)).not.toHaveProperty("source");

      // The record already refers to the photo, so it is not uploaded twice.
      await box.flipFavorite(db!, hh, id);
      expect(host.uploads).toBe(1);
      expect(await recordOf(id)).toMatchObject({ favorite: true, recipe: { embed: { images: [{}] } } });
    });

    it("goes to the space without a photo the lexicon would refuse", async () => {
      bucket.size = 1_000_001;
      const id = await create({ image });
      expect(host.uploads).toBe(0);
      expect((await recordOf(id))!.recipe).not.toHaveProperty("embed");
      expect(await row(id)).toMatchObject({ publish_state: "synced" });
    });

    it("is edited in place", async () => {
      const id = await create({ image });
      const { rkey } = (await row(id))!;
      const opened = await write.getRecipeForEdit({ data: { recipeId: id } });
      expect(opened).toMatchObject({
        record: { name: "Gran's toast", attribution: RECORD.attribution },
        sourceUrl: null,
        imageUrl: expect.stringContaining(image.uploadId) as string,
      });

      const edited = { ...opened!.record, name: "Our toast", ingredients: ["rye"] };
      expect(await write.updateRecipe({ data: { recipeId: id, record: edited, image: null } })).toEqual({ status: "ok", household: "synced" });
      expect((await row(id))!.rkey).toBe(rkey);
      const record = await recordOf(id);
      expect(record).toMatchObject({ recipe: { name: "Our toast", ingredients: ["rye"] } });
      expect(record!.recipe).not.toHaveProperty("embed");
      expect(await box.readHouseholdRecipeDetail(db!, ANN, hh, id)).toMatchObject({
        title: "Our toast",
        ingredients: ["rye"],
        visibility: "household",
        pending: false,
        images: [],
      });
    });

    it("keeps an import's credit whatever an edit sends", async () => {
      const id = await create({ sourceUrl: "https://example.com/toast" });
      await write.updateRecipe({ data: { recipeId: id, record: { ...RECORD, name: "Mine now" } } });
      expect(await recordOf(id)).toMatchObject({ recipe: { name: "Mine now", attribution: { url: "https://example.com/toast" } } });
    });

    it("refuses an edit with nothing in it, and one from outside the box", async () => {
      const id = await create();
      expect(await write.updateRecipe({ data: { recipeId: id, record: { ...RECORD, attribution: undefined } } })).toMatchObject({
        status: "invalid",
        issues: [{ path: "attribution" }],
      });
      expect(await write.getRecipeForEdit({ data: { recipeId: PUBLIC } })).toBeNull();
      expect(await write.updateRecipe({ data: { recipeId: PUBLIC, record: RECORD } })).toMatchObject({ status: "invalid" });
      expect(await recordOf(id)).toMatchObject({ recipe: { name: "Gran's toast" } });
    });

    it("becomes a link when it is published, under the same key and without its note", async () => {
      const id = await create({ image });
      await box.writeSharedNote(db!, ANN, hh, id, "Secret");
      const { rkey } = (await row(id))!;

      expect(await write.publishRecipe({ data: { recipeId: id } })).toEqual({ status: "ok", recipeId: id, published: true, household: "synced" });
      expect(JSON.stringify(pds.create.mock.calls)).not.toContain("Secret");
      expect((await row(id))!.rkey).toBe(rkey);
      const record = await recordOf(id);
      expect(record).toMatchObject({ source: { uri: `at://${ANN}/exchange.recipe.recipe/x`, cid: CID }, note: "Secret" });
      expect(record).not.toHaveProperty("recipe");
      expect(await db!.selectFrom("recipe_image").select("blob_cid").where("recipe_id", "=", id).execute()).toEqual([{ blob_cid: PHOTO_CID }]);
      expect(await write.updateRecipe({ data: { recipeId: id, record: RECORD } })).toMatchObject({ status: "invalid" });
    });

    it("still reaches the household when publishing it fails", async () => {
      const { AtprotoScopeError } = await import("#/lib/atproto/recipe-writes");
      pds.create.mockRejectedValue(new AtprotoScopeError("repo:exchange.recipe.recipe"));
      const result = await write.saveRecipe({ data: { record: RECORD, publish: true } });
      if (result.status !== "reauth_required") throw new Error(result.status);
      made.push(result.recipeId);
      expect(result.household).toBe("synced");
      expect(await recordOf(result.recipeId)).toMatchObject({ recipe: { name: "Gran's toast" } });
    });
  });

  it("saves a draft to the household when asked", async () => {
    await household({ withGroup: false });
    const id = await create();
    await db!.insertInto("household_group").values({ household_id: hh, group_did: groupDid, host: "http://fake.host", authorized_by_did: ANN }).execute();
    expect(await box.readHouseholdRecipeDetail(db!, ANN, hh, id)).toMatchObject({ visibility: "draft", canSaveToHousehold: true });

    expect(await write.saveDraftToHousehold({ data: { recipeId: id } })).toEqual({ household: "synced" });
    expect(await recordOf(id)).toMatchObject({ recipe: { name: "Gran's toast" } });
    expect(await box.readHouseholdRecipeDetail(db!, ANN, hh, id)).toMatchObject({ visibility: "household", canSaveToHousehold: false });
  });

  it("carries an import, with its notes: one recipe of its own and one that was already public", async () => {
    const imp = await import("../recipe-import");
    const { sessionId } = await imp.runOpenImportSession(db!, ANN, hh, { importer: "paprika", fileName: "Mine", totalCount: 2 });
    const from = { sourceText: null, meta: {} };
    const results = await imp.runCommitImportChunk(db!, ANN, hh, {
      sessionId,
      items: [
        {
          ...from,
          action: "import",
          clientId: "i",
          entryName: "i.html",
          record: { ...RECORD, attribution: undefined },
          sourceUrl: `https://example.com/${RUN}`,
          attribution: null,
          imageSourceUrl: null,
          notes: "Halve the salt.",
          tags: [],
        },
        { ...from, action: "link", clientId: "l", entryName: "l.html", existingRecipeId: PUBLIC, notes: "Gran's." },
      ],
    });
    const [imported] = results;
    if (imported.status !== "imported") throw new Error(JSON.stringify(results));
    made.push(imported.recipeId);
    await sync.flushHousehold(hh);
    expect(await recordOf(imported.recipeId)).toMatchObject({ recipe: { name: "Gran's toast" }, note: "Halve the salt." });
    expect(await recordOf(PUBLIC)).toMatchObject({ source: { uri: PUBLIC_URI }, note: "Gran's." });
  });

  it("owes a write for each recipe a member brings with them", async () => {
    const { importMemberRecipes } = await import("./autoimport");
    await db!.updateTable("recipe").set({ did: ANN }).where("id", "=", PUBLIC).execute();
    expect(await db!.transaction().execute((trx) => importMemberRecipes(trx, hh, ANN))).toEqual({ added: 1 });
    expect(await row(PUBLIC)).toMatchObject({ publish_state: "stale", rkey: expect.any(String) as string });
    await sync.flushHousehold(hh);
    expect(await recordOf(PUBLIC)).toMatchObject({ source: { uri: PUBLIC_URI } });
  });
});
