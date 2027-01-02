import { sql } from "kysely";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GroupHostError } from "#/lib/atproto/group-host-errors";
import { AtprotoScopeError } from "#/lib/atproto/recipe-writes";
import { PERSONAL_SCOPE } from "#/lib/atproto/scopes";
import { ulid } from "./ids";

/**
 * Migrating a household made before groups, against a real Postgres and a fake
 * group host. The fake's refusals were each seen on group-host 0.16.0.
 * `scripts/e2e-migrate-households.mjs` does the same against the real one.
 *
 * EVERY RUN HERE NAMES ITS HOUSEHOLD. Without one, `migrateHouseholds` would give
 * every household in the shared dev database a group on a host that is not there.
 *
 * Skips without a database, like every `*.db.test.ts`.
 */

type Group = { did: string; name: string; members: Map<string, string[]>; asked: Set<string>; approver: string | null; space: boolean };

const host = vi.hoisted(() => ({
  groups: new Map<string, unknown>(),
  /** `<collection>/<rkey>` → record, for the household space. */
  records: new Map<string, Record<string, unknown>>(),
  /** People whose stored session cannot make these calls. */
  unable: new Set<string>(),
  calls: [] as string[],
  /** Called before each host call; throws to make it fail. */
  before: (_call: string): void => {},
  /** Handles somebody else has. */
  taken: new Set<string>(),
}));

const RECIPE_NSID = "recipes.buttery.savedRecipe";
const COLLECTION_NSID = "recipes.buttery.collection";

const groups = () => host.groups as Map<string, Group>;
const groupByDid = (did: string): Group => [...groups().values()].find((g) => g.did === did)!;
const newDid = () =>
  `did:plc:${ulid()
    .toLowerCase()
    .replaceAll(/[0189]/g, "a")
    .slice(-24)}`;
function called(call: string): void {
  host.before(call);
  host.calls.push(call);
}

function asPerson(did: string, method: string, input: Record<string, string>): unknown {
  if (host.unable.has(did)) throw new AtprotoScopeError(`rpc:${method}`);
  called(method);
  if (method === "org.atgrp.internal.createGroup") {
    if (groups().has(input.handle) || host.taken.has(input.handle)) throw new GroupHostError(400, "HandleTaken", "is taken");
    const made: Group = { did: newDid(), name: input.displayName, members: new Map([[did, ["admin", "member"]]]), asked: new Set(), approver: null, space: false };
    groups().set(input.handle, made);
    return { did: made.did };
  }
  if (method !== "org.atgrp.requestJoin") throw new Error(`unexpected ${method}`);
  if (groupByDid(input.group).members.has(did)) return { status: "admitted" };
  groupByDid(input.group).asked.add(did);
  return { status: "pending" };
}

function asGroup(did: string, method: string, input: Record<string, unknown>): unknown {
  called(typeof input.collection === "string" ? `${method} ${input.collection}` : method);
  const g = groupByDid(did);
  if (method === "com.atproto.space.createSpace") {
    if (g.space) throw new GroupHostError(400, "SpaceAlreadyExists", "exists");
    return (g.space = true);
  }
  if (method === "com.atproto.space.listRecords") return { records: [...g.members.keys()].map((rkey) => ({ rkey })) };
  if (method === "com.atproto.space.getRecord") {
    if (!g.members.has(input.rkey as string)) throw new GroupHostError(400, "RecordNotFound", "no such record");
    return { value: { roles: g.members.get(input.rkey as string) } };
  }
  if (method !== "com.atproto.space.putRecord") throw new Error(`unexpected ${method}`);
  const record = input.record as Record<string, unknown>;
  const rkey = input.rkey as string;
  if (input.collection === "org.atgrp.membership") {
    if (!g.asked.delete(rkey)) throw new GroupHostError(400, "JoinRequestNotFound", "has not asked");
    return g.members.set(rkey, record.roles as string[]);
  }
  host.records.set(`${String(input.collection)}/${rkey}`, record);
  return { cid: `cid-${host.calls.length}` };
}

/** Functions must reject, not throw, as the real async ones do. */
const later = <T>(run: () => unknown): Promise<T> => new Promise((resolve) => resolve(run() as T));

vi.mock("#/lib/atproto/group-host", () => ({
  groupHostUrl: () => "http://fake.host",
  describeGroupHost: () => later(() => (called("describe"), { did: "did:web:fake.host", handleDomain: ".fake.test" })),
  findGroupByHandle: (handle: string) => later(() => (called("resolveHandle"), groups().get(handle)?.did ?? null)),
  isAddressFree: (handle: string) => later(() => (called("checkAddress"), !groups().has(handle) && !host.taken.has(handle))),
  assertPersonMayCall: (did: string) =>
    later(() => {
      if (host.unable.has(did)) throw new AtprotoScopeError(null);
    }),
  callHostAsPerson: (did: string, method: string, input: Record<string, string>) => later(() => asPerson(did, method, input)),
  callAsGroup: (did: string, method: string, call: { input?: Record<string, unknown>; params?: Record<string, unknown> }) =>
    later(() => asGroup(did, method, call.input ?? call.params ?? {})),
  authorizeGroupSession: (did: string, approver: string) =>
    later(() => {
      called("authorize");
      if (!groupByDid(did).members.has(approver)) throw new GroupHostError(403, "Forbidden", "you hold no role in this group");
      groupByDid(did).approver = approver;
    }),
}));

async function connectOrSkip() {
  const skip = (reason: string) => {
    process.stderr.write(`\nSKIPPING household migration DB tests — ${reason}.\nRun them against the local dev stack with \`pnpm test:db\`.\n\n`);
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

const RUN = ulid();
const ANN = `did:test:mig-ann-${RUN}`;
const BEN = `did:test:mig-ben-${RUN}`;
const PEOPLE = [ANN, BEN];
const [PUBLIC, SOUP, BREAD] = ["PUBLIC", "SOUP", "BREAD"].map((name) => `MIG-${name}-${RUN}`);
const RECIPES = [PUBLIC, SOUP, BREAD];
const SOURCE = { uri: `at://did:plc:ewvi7nxzyoun6zhxrhs64oiz/exchange.recipe.recipe/${PUBLIC}`, cid: "bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm" };

describe.skipIf(!db)("migrating a household made before groups", () => {
  let hh: string;
  let collection: string;
  let printed: string[];

  async function clean(): Promise<void> {
    await db!.deleteFrom("household").where("created_by_did", "in", PEOPLE).execute();
    await db!.deleteFrom("recipe").where("id", "in", RECIPES).execute();
    await db!.deleteFrom("atproto_oauth_session").where("key", "in", PEOPLE).execute();
  }

  beforeEach(async () => {
    await clean();
    host.groups.clear();
    host.records.clear();
    host.unable.clear();
    host.taken.clear();
    host.calls.length = 0;
    host.before = () => {};
    printed = [];

    hh = ulid();
    collection = ulid();
    await db!.insertInto("household").values({ id: hh, name: "Old kitchen", created_by_did: ANN }).execute();
    await db!
      .insertInto("household_member")
      .values([
        { household_id: hh, did: ANN, role: "owner", invited_by_did: null, joined_at: new Date("2026-01-01") },
        { household_id: hh, did: BEN, role: "member", invited_by_did: ANN, joined_at: new Date("2026-02-01") },
      ])
      .execute();
    for (const did of PEOPLE) {
      const value = JSON.stringify({ tokenSet: { scope: PERSONAL_SCOPE } });
      await db!.insertInto("atproto_oauth_session").values({ id: ulid(), key: did, value, createdAt: new Date(), updatedAt: new Date() }).execute();
    }
    await db!
      .insertInto("recipe")
      .values([
        { id: PUBLIC, origin: "sync", visibility: "public", name: "Pie", uri: SOURCE.uri, cid: SOURCE.cid },
        { id: SOUP, origin: "local", visibility: "draft", name: "Soup", uri: null, cid: null },
        { id: BREAD, origin: "local", visibility: "draft", name: "Bread", uri: null, cid: null },
      ])
      .execute();
    for (const recipe_id of [SOUP, BREAD]) {
      await db!.insertInto("recipe_ingredient").values({ recipe_id, ordinal: 0, text: "water" }).execute();
      await db!.insertInto("recipe_instruction").values({ recipe_id, ordinal: 0, text: "Heat." }).execute();
    }
    await db!
      .insertInto("household_recipe")
      .values(RECIPES.map((recipe_id) => ({ household_id: hh, recipe_id, added_by_did: BEN, favorite: recipe_id === SOUP })))
      .execute();
    await db!.insertInto("household_recipe_note").values({ household_id: hh, recipe_id: SOUP, body: "More salt", author_did: BEN }).execute();
    await db!.insertInto("recipe_collection").values({ id: collection, household_id: hh, name: "Weeknights", position: 0, created_by_did: ANN }).execute();
    await db!
      .insertInto("recipe_collection_entry")
      .values([BREAD, PUBLIC].map((recipe_id, position) => ({ collection_id: collection, household_id: hh, recipe_id, position, added_by_did: ANN })))
      .execute();
  });

  afterAll(async () => {
    if (db) await clean();
  });

  const migrate = async ({ dryRun = false } = {}) => {
    const { migrateHouseholds } = await import("./migrate");
    const [report] = await migrateHouseholds({ dryRun, householdId: hh, print: (line) => printed.push(line) });
    return report;
  };
  /** The only one there is, whatever its handle. */
  const theGroup = () => [...groups().values()][0] as Group | undefined;
  const handles = () => [...groups().keys()];
  const intended = async () => (await db!.selectFrom("household").select("group_handle").where("id", "=", hh).executeTakeFirstOrThrow()).group_handle;
  const groupRow = () => db!.selectFrom("household_group").selectAll().where("household_id", "=", hh).executeTakeFirst();
  const boxRows = () => db!.selectFrom("household_recipe").select(["recipe_id", "rkey", "publish_state"]).where("household_id", "=", hh).orderBy("recipe_id").execute();
  const rkeyOf = async (recipeId: string) => (await boxRows()).find((row) => row.recipe_id === recipeId)?.rkey;
  const puts = () => host.calls.filter((call) => call.startsWith("com.atproto.space.putRecord recipes.")).length;

  const INDEX_COLUMNS = ["group_handle", "rkey", "record_cid", "publish_state", "space_revision", "space_image", "space_cid"];
  /** Every row of the household as text: all columns, or without the space index. */
  async function snapshot({ index }: { index: boolean }): Promise<Record<string, string[]>> {
    const ours: Record<string, ReturnType<typeof sql>> = {
      household: sql`id = ${hh}`,
      household_member: sql`household_id = ${hh}`,
      household_recipe: sql`household_id = ${hh}`,
      household_recipe_note: sql`household_id = ${hh}`,
      recipe_collection: sql`household_id = ${hh}`,
      recipe_collection_entry: sql`household_id = ${hh}`,
      household_group: sql`household_id = ${hh} and ${index}`,
      recipe: sql`id = any(${RECIPES}::text[])`,
      recipe_ingredient: sql`recipe_id = any(${RECIPES}::text[])`,
      recipe_instruction: sql`recipe_id = any(${RECIPES}::text[])`,
      atproto_oauth_session: sql`key = any(${PEOPLE}::text[])`,
    };
    const taken: Record<string, string[]> = {};
    for (const [table, where] of Object.entries(ours)) {
      const drop = index ? [] : INDEX_COLUMNS;
      const { rows } = await sql<{ row: string }>`select (to_jsonb(t) - ${drop}::text[])::text as row from ${sql.table(table)} t where ${where} order by 1`.execute(db!);
      taken[table] = rows.map((r) => r.row);
    }
    return taken;
  }

  it("a dry run asks no server and writes nothing", async () => {
    const before = await snapshot({ index: true });
    expect(await migrate({ dryRun: true })).toEqual({ id: hh, outcome: "finished", waiting: [] });
    expect(host.calls).toEqual([]);
    expect(await snapshot({ index: true })).toEqual(before);
    expect(printed.join("\n")).toContain("would write 3 recipes and 1 collection");
  });

  it("gives it a group, its members, and a record for everything", async () => {
    const before = await snapshot({ index: false });
    expect(await migrate()).toEqual({ id: hh, outcome: "finished", waiting: [] });

    expect(theGroup()).toMatchObject({ name: "Old kitchen", approver: ANN, space: true });
    expect(Object.fromEntries(theGroup()!.members)).toEqual({ [ANN]: ["admin", "member"], [BEN]: ["member"] });
    expect(await groupRow()).toMatchObject({ group_did: theGroup()!.did, state: "active", authorized_by_did: ANN, host: "http://fake.host" });

    expect((await boxRows()).map((row) => row.publish_state)).toEqual(["synced", "synced", "synced"]);
    expect(host.records.size).toBe(4);
    expect(host.records.get(`${RECIPE_NSID}/${await rkeyOf(PUBLIC)}`)).toMatchObject({ source: SOURCE });
    expect(host.records.get(`${RECIPE_NSID}/${await rkeyOf(SOUP)}`)).toMatchObject({ recipe: { name: "Soup" }, note: "More salt", favorite: true, addedBy: BEN });
    expect(host.records.get(`${COLLECTION_NSID}/${collection}`)).toMatchObject({
      name: "Weeknights",
      items: [{ savedRecipe: await rkeyOf(BREAD) }, { savedRecipe: await rkeyOf(PUBLIC) }],
    });

    expect(await snapshot({ index: false })).toEqual(before);
  });

  it("does nothing the second time", async () => {
    await migrate();
    const before = await snapshot({ index: true });
    host.calls.length = 0;
    expect(await migrate()).toEqual({ id: hh, outcome: "unchanged", waiting: [] });
    expect(host.calls).toEqual(["describe", "com.atproto.space.listRecords org.atgrp.membership"]);
    expect(await snapshot({ index: true })).toEqual(before);
  });

  it("uses the group of a run that stopped before recording it", async () => {
    const before = await snapshot({ index: false });
    for (const step of ["authorize", "com.atproto.space.createSpace"]) {
      host.before = (call) => {
        if (call === step) throw new GroupHostError(0, "Unreachable", "down");
      };
      expect((await migrate()).outcome).toBe("failed");
      expect(await snapshot({ index: false })).toEqual(before);
      expect(await groupRow()).toBeUndefined();
      expect(await intended()).toBe("old-kitchen.fake.test");
    }
    // And one that got as far as the space.
    theGroup()!.space = true;
    host.before = () => {};
    const { did } = theGroup()!;

    expect((await migrate()).outcome).toBe("finished");
    expect((await groupRow())?.group_did).toBe(did);
    expect(host.calls.filter((call) => call.endsWith("createGroup"))).toHaveLength(1);
  });

  it("still finds a group made under the old handle, from the household's id", async () => {
    const handle = `${hh.toLowerCase()}.fake.test`;
    asPerson(ANN, "org.atgrp.internal.createGroup", { handle, displayName: "Old kitchen" });
    host.calls.length = 0;

    expect((await migrate()).outcome).toBe("finished");
    expect(host.calls).not.toContain("org.atgrp.internal.createGroup");
    expect((await groupRow())?.group_did).toBe(theGroup()!.did);
    expect(await intended()).toBe(handle);
  });

  it("makes the handle from the name, and steps aside when it is taken", async () => {
    host.taken.add("old-kitchen.fake.test");
    // Free when it is looked up, and gone when the group is asked for.
    let raced = false;
    host.before = (call) => {
      if (call.endsWith("createGroup") && !raced) {
        raced = true;
        host.taken.add("old-kitchen-2.fake.test");
      }
    };
    expect((await migrate()).outcome).toBe("finished");
    expect(handles()).toEqual(["old-kitchen-3.fake.test"]);
    expect(await intended()).toBe("old-kitchen-3.fake.test");
  });

  it("gives up a handle the host refused, so nobody else's group is taken for this one's", async () => {
    host.before = (call) => {
      if (call.endsWith("createGroup")) throw new GroupHostError(403, "NotAllowed", "by invite only");
    };
    expect((await migrate()).outcome).toBe("failed");
    expect(await intended()).toBeNull();
    // It may have been made if the host only failed to answer.
    host.before = (call) => {
      if (call.endsWith("createGroup")) throw new GroupHostError(0, "Unreachable", "down");
    };
    expect((await migrate()).outcome).toBe("failed");
    expect(await intended()).toBe("old-kitchen.fake.test");
  });

  describe("by an owner, from settings", () => {
    const convert = async (did = ANN, label = "smiths") => (await import("./migrate")).convertHouseholdAs(did, hh, label);
    const written = () => vi.waitFor(async () => expect((await boxRows()).map((row) => row.publish_state)).toEqual(["synced", "synced", "synced"]));

    it("does what the script does, under the handle they picked", async () => {
      const before = await snapshot({ index: false });
      expect(await convert()).toEqual({ handle: "smiths.fake.test", waiting: [], failed: [] });
      expect(handles()).toEqual(["smiths.fake.test"]);
      expect(Object.fromEntries(theGroup()!.members)).toEqual({ [ANN]: ["admin", "member"], [BEN]: ["member"] });
      expect(await groupRow()).toMatchObject({ group_did: theGroup()!.did, state: "active", authorized_by_did: ANN });
      await written();
      await vi.waitFor(() => expect(host.records.size).toBe(4));
      expect(await snapshot({ index: false })).toEqual(before);
      await vi.waitFor(async () => expect(await migrate()).toEqual({ id: hh, outcome: "unchanged", waiting: [] }));
    });

    it("is refused for a member, and for someone outside", async () => {
      await expect(convert(BEN)).rejects.toMatchObject({ code: "insufficient_role" });
      await expect(convert("did:test:nobody")).rejects.toMatchObject({ code: "not_a_member" });
      expect(host.calls).toEqual([]);
    });

    it("runs on the owner who asked, not the first one", async () => {
      await db!.updateTable("household_member").set({ role: "owner" }).where("household_id", "=", hh).where("did", "=", BEN).execute();
      await convert(BEN);
      expect((await groupRow())?.authorized_by_did).toBe(BEN);
      await written();
    });

    it("asks the owner to sign in again before anything is made", async () => {
      host.unable.add(ANN);
      const { resolveRefusals } = await import("./group");
      expect(await resolveRefusals(() => convert())).toMatchObject({ status: "reauth_required" });
      expect(host.calls).toEqual([]);
      expect(await intended()).toBeNull();
    });

    it("says so when the handle is taken, and can be tried again with another", async () => {
      host.taken.add("smiths.fake.test");
      const { resolveRefusals } = await import("./group");
      expect(await resolveRefusals(() => convert())).toEqual({ status: "handle_taken" });
      expect(await intended()).toBeNull();
      expect((await convert(ANN, "jones")).handle).toBe("jones.fake.test");
      await written();
    });

    it("finishes the group an earlier try made, whatever is picked now, and so does the script", async () => {
      host.before = (call) => {
        if (call === "authorize") throw new GroupHostError(0, "Unreachable", "down");
      };
      await expect(convert()).rejects.toThrow("down");
      host.before = () => {};
      const { readHouseholdAccount } = await import("./account-view");
      expect(await readHouseholdAccount(hh, ANN)).toMatchObject({ state: "none", unfinishedHandle: "smiths.fake.test" });
      expect((await convert(ANN, "jones")).handle).toBe("smiths.fake.test");
      expect(handles()).toEqual(["smiths.fake.test"]);
      await written();
    });

    it("leaves the handle picked in settings to the script", async () => {
      host.before = (call) => {
        if (call === "authorize") throw new GroupHostError(0, "Unreachable", "down");
      };
      await expect(convert()).rejects.toThrow("down");
      host.before = () => {};
      expect((await migrate()).outcome).toBe("finished");
      expect(handles()).toEqual(["smiths.fake.test"]);
    });

    it("lets one of two at once through, and tells the other it is done, not to try again", async () => {
      const results = await Promise.allSettled([convert(), convert(ANN, "jones")]);
      expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      const refused = results.find((result) => result.status === "rejected");
      expect(String(refused?.reason)).toContain("has its account already");
      expect(groups().size).toBe(1);
      await written();
    });

    it("lets the second of two at once finish what the first could not", async () => {
      let failed = false;
      host.before = (call) => {
        if (call === "com.atproto.space.createSpace" && !failed) {
          failed = true;
          throw new GroupHostError(500, "Broken", "broken");
        }
      };
      const results = await Promise.allSettled([convert(), convert(ANN, "jones")]);
      expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
      expect(groups().size).toBe(1);
      expect(await groupRow()).toBeDefined();
      await written();
    });

    it("keeps what a person could not read out of the refusal", async () => {
      host.before = (call) => {
        if (call === "com.atproto.space.createSpace") throw new Error('duplicate key value violates unique constraint "x"');
      };
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      await expect(convert()).rejects.toThrow("Something went wrong while converting this household.");
      expect(String(logged.mock.calls[0][1])).toContain("duplicate key");
      logged.mockRestore();
    });

    it("says who has to finish what another owner started, when they are the only one in the group", async () => {
      await db!.updateTable("household_member").set({ role: "owner" }).where("household_id", "=", hh).where("did", "=", BEN).execute();
      host.before = (call) => {
        if (call === "com.atproto.space.createSpace") throw new GroupHostError(500, "Broken", "broken");
      };
      await expect(convert(BEN)).rejects.toThrow("broken");
      host.before = () => {};
      host.unable.add(BEN);
      await expect(convert(ANN)).rejects.toThrow("Another owner started converting this household");
      host.unable.clear();
      await convert(ANN);
      expect((await groupRow())?.authorized_by_did).toBe(BEN);
      expect(groups().size).toBe(1);
      await written();
    });

    it("beside the script, makes one group, and neither fails", async () => {
      const [, report] = await Promise.all([convert(), migrate()]);
      expect(["finished", "unchanged"]).toContain(report.outcome);
      expect(groups().size).toBe(1);
      await written();
    });

    it("reports a waiting member by name, who joins from the settings page once they can, and only when they ask", async () => {
      const { joinGroupAs } = await import("./join");
      const { readHouseholdAccount } = await import("./account-view");
      const scope = (value: string) =>
        db!
          .updateTable("atproto_oauth_session")
          .set({ value: JSON.stringify({ tokenSet: { scope: value } }) })
          .where("key", "=", BEN)
          .execute();
      await scope("atproto");
      host.unable.add(BEN);
      expect(await convert()).toMatchObject({ waiting: [BEN], failed: [] });
      await written();
      expect(await readHouseholdAccount(hh, BEN)).toMatchObject({ you: "needs_sign_in" });
      expect(await readHouseholdAccount(hh, ANN)).toMatchObject({ you: "in" });

      await expect(joinGroupAs(BEN, hh)).rejects.toThrow(AtprotoScopeError);
      expect(theGroup()!.members.has(BEN)).toBe(false);

      await scope(PERSONAL_SCOPE);
      host.unable.clear();
      expect(await readHouseholdAccount(hh, BEN)).toMatchObject({ you: "can_join" });
      expect(theGroup()!.members.has(BEN)).toBe(false);
      await joinGroupAs(BEN, hh);
      expect(theGroup()!.members.get(BEN)).toEqual(["member"]);
      expect(await readHouseholdAccount(hh, BEN)).toMatchObject({ you: "in" });

      // Joining twice is a no-op.
      await joinGroupAs(BEN, hh);
      expect(theGroup()!.members.get(BEN)).toEqual(["member"]);
    });

    it("does not let in someone who has left, or anyone while the account is disconnected", async () => {
      const { joinGroupAs } = await import("./join");
      host.unable.add(BEN);
      await convert();
      await written();
      host.unable.clear();
      await db!.updateTable("household_group").set({ state: "needs_reauth" }).where("household_id", "=", hh).execute();
      await expect(joinGroupAs(BEN, hh)).rejects.toThrow();
      await db!.updateTable("household_group").set({ state: "active" }).where("household_id", "=", hh).execute();
      await db!.updateTable("household_member").set({ deleted_at: new Date() }).where("household_id", "=", hh).where("did", "=", BEN).execute();
      await expect(joinGroupAs(BEN, hh)).rejects.toThrow();
      expect([...theGroup()!.members.keys()]).toEqual([ANN]);
    });

    it("tells the owner before converting what will go and who will join", async () => {
      const { readHouseholdAccount } = await import("./account-view");
      const view = await readHouseholdAccount(hh, ANN);
      if (view.state !== "none") throw new Error("converted");
      expect(view.preview.recipes).toBeGreaterThan(0);
      expect(view.preview).toMatchObject({ joining: [BEN], waiting: [] });
    });
  });

  it("carries on with the records a stopped run left, and does not send the others again", async () => {
    host.before = (call) => {
      if (call.startsWith("com.atproto.space.putRecord recipes.") && puts() === 2) throw new GroupHostError(429, "RateLimitExceeded", "too many writes");
    };
    expect((await migrate()).outcome).toBe("failed");
    expect(printed.at(-1)).toContain("stopped with 1 recipe and 1 collection still to write: too many writes");
    const written = new Map(host.records);
    const keys = (await boxRows()).map((row) => row.rkey);

    host.before = () => {};
    expect((await migrate()).outcome).toBe("finished");
    expect(puts()).toBe(4);
    expect(host.records.size).toBe(4);
    for (const [key, record] of written) expect(host.records.get(key)).toBe(record);
    expect((await boxRows()).map((row) => row.rkey)).toEqual(keys);
  });

  it("fails, and says so, when one record is refused, and still writes the rest", async () => {
    await db!
      .updateTable("recipe")
      .set({ name: "x".repeat(20_000) })
      .where("id", "=", SOUP)
      .execute();
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await migrate()).outcome).toBe("failed");
    expect(printed.join("\n")).toContain("FAILED: 1 recipe and 0 collections could not be written");
    expect(host.records.size).toBe(3);
    vi.restoreAllMocks();
  });

  it("skips a household whose owner has no usable session, though a member has", async () => {
    host.unable.add(ANN);
    await db!.deleteFrom("atproto_oauth_session").where("key", "=", ANN).execute();
    const before = await snapshot({ index: true });
    expect((await migrate({ dryRun: true })).outcome).toBe("skipped");
    expect((await migrate()).outcome).toBe("skipped");
    expect(groups().size).toBe(0);
    expect(await snapshot({ index: true })).toEqual(before);
  });

  it("goes through another owner when the first cannot", async () => {
    await db!.updateTable("household_member").set({ role: "owner" }).where("household_id", "=", hh).where("did", "=", BEN).execute();
    host.unable.add(ANN);
    expect(await migrate()).toEqual({ id: hh, outcome: "finished", waiting: [ANN] });
    expect((await groupRow())?.authorized_by_did).toBe(BEN);
    host.unable.clear();
    await migrate();
    expect(theGroup()!.members.get(ANN)).toEqual(["admin", "member"]);
  });

  it("leaves out a member with no usable session, and joins them once they have one", async () => {
    host.unable.add(BEN);
    expect(await migrate()).toEqual({ id: hh, outcome: "finished", waiting: [BEN] });
    expect([...theGroup()!.members.keys()]).toEqual([ANN]);
    expect(host.records.size).toBe(4);

    expect(await migrate()).toEqual({ id: hh, outcome: "unchanged", waiting: [BEN] });
    host.unable.clear();
    expect(await migrate()).toEqual({ id: hh, outcome: "finished", waiting: [] });
    expect(theGroup()!.members.get(BEN)).toEqual(["member"]);
    expect(puts()).toBe(4);
  });

  it("shortens a long name for the group only", async () => {
    const name = "k".repeat(80);
    await db!.updateTable("household").set({ name }).where("id", "=", hh).execute();
    await migrate();
    expect(theGroup()!.name).toBe(`${"k".repeat(63)}…`);
    expect((await db!.selectFrom("household").select("name").where("id", "=", hh).executeTakeFirst())?.name).toBe(name);
  });

  it("shortens a name that is over the host's limit in bytes", async () => {
    const family = "👨‍👩‍👧‍👦";
    await db!
      .updateTable("household")
      .set({ name: family.repeat(64) })
      .where("id", "=", hh)
      .execute();
    await migrate();
    const { name } = theGroup()!;
    expect(name).toBe(`${family.repeat(25)}…`);
    expect(Buffer.byteLength(name)).toBeLessThanOrEqual(640);
  });

  it("leaves a disconnected household to its owner", async () => {
    await migrate();
    await db!.updateTable("household_group").set({ state: "needs_reauth" }).where("household_id", "=", hh).execute();
    host.calls.length = 0;
    expect((await migrate()).outcome).toBe("skipped");
    expect(host.calls).toEqual(["describe"]);
  });

  // The other run is stood in for by its lock, held on a connection of our own:
  // two real runs started together race, and the first can finish before the
  // second looks.
  it("does not run beside another run", async () => {
    const { RUN_LOCK } = await import("./migrate");
    await db!.connection().execute(async (theirs) => {
      await sql`select pg_advisory_lock(${RUN_LOCK}::bigint)`.execute(theirs);
      try {
        await expect(migrate()).rejects.toThrow("already migrating");
        expect(host.calls).toEqual([]);
      } finally {
        await sql`select pg_advisory_unlock(${RUN_LOCK}::bigint)`.execute(theirs);
      }
    });
    expect((await migrate()).outcome).toBe("finished");
  });

  it("does not touch a deleted household", async () => {
    await db!.updateTable("household").set({ deleted_at: new Date() }).where("id", "=", hh).execute();
    await expect(migrate()).rejects.toThrow("There is no household");
  });
});
