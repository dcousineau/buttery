import { sql } from "kysely";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GroupForbiddenError, GroupHostError, GroupSessionLostError, LastAdminError } from "#/lib/atproto/group-host-errors";
import { AtprotoScopeError } from "#/lib/atproto/recipe-writes";
import { AlreadyInHouseholdError, LastOwnerError } from "./errors";
import { ulid } from "./ids";

/**
 * Household changes against a real Postgres and a fake group host.
 *
 * The fake stands in for `#/lib/atproto/group-host` and keeps the few rules of the
 * real one these functions depend on, each seen on group-host 0.16.0: only someone
 * who asked is admitted, the last admin stays, a grant dies with its approver's
 * membership, and an approver who is no longer admin may not write memberships.
 * `scripts/e2e-households.mjs` runs the same flows against the real host.
 *
 * Skips without a database, like every `*.db.test.ts`.
 */

// --- the fake host --------------------------------------------------------

type Group = { handle: string; members: Map<string, string[]>; asked: Set<string>; name: string; approver: string | null; space: boolean };

const host = vi.hoisted(() => ({
  groups: new Map<string, unknown>(),
  /** People whose own grant predates the host's scopes. */
  unscoped: new Set<string>(),
  /** Method name → the error its next call throws. */
  failNext: new Map<string, Error>(),
  calls: [] as string[],
  nextDid: "",
  /** Handles somebody outside Buttery has. */
  taken: new Set<string>(),
}));

const group = (did: string): Group => {
  const found = host.groups.get(did) as Group | undefined;
  if (!found) throw new GroupHostError(400, "GroupNotFound", "no such group here");
  return found;
};
const isAdmin = (g: Group, did: string) => g.members.get(did)?.includes("admin") ?? false;
const setMembers = (g: Group, next: Map<string, string[]>) => {
  if (![...next.values()].some((roles) => roles.includes("admin"))) throw new LastAdminError(400, "LastConfigurer", "no admin");
  g.members = next;
};

function called(method: string): void {
  host.calls.push(method);
  const failure = host.failNext.get(method);
  host.failNext.delete(method);
  if (failure) throw failure;
}

const isFree = (handle: string) => !host.taken.has(handle) && ![...(host.groups as Map<string, Group>).values()].some((g) => g.handle === handle);

function asPerson(did: string, method: string, input: Record<string, unknown>): unknown {
  if (host.unscoped.has(did)) throw new AtprotoScopeError(`rpc:${method}`);
  called(method);
  if (method === "org.atgrp.internal.createGroup") {
    if (!isFree(input.handle as string)) throw new GroupHostError(400, "HandleTaken", "is taken");
    host.groups.set(host.nextDid, {
      handle: input.handle as string,
      members: new Map([[did, ["admin", "member"]]]),
      asked: new Set(),
      name: input.displayName as string,
      approver: null,
      space: false,
    } satisfies Group);
    return { did: host.nextDid };
  }
  const g = group(input.group as string);
  if (method === "org.atgrp.internal.deleteGroup") return host.groups.delete(input.group as string);
  if (method === "org.atgrp.requestJoin") {
    if (g.members.has(did)) return { status: "admitted" };
    g.asked.add(did);
    return { status: "pending" };
  }
  if (method === "org.atgrp.leaveGroup") {
    if (!g.members.has(did)) throw new GroupHostError(400, "NotAMember", "you are not a member");
    setMembers(g, new Map([...g.members].filter(([m]) => m !== did)));
    if (g.approver === did) g.approver = null;
    return null;
  }
  throw new Error(`unexpected ${method}`);
}

function asGroup(did: string, method: string, call: { input?: Record<string, unknown> }): unknown {
  const input = call.input ?? {};
  called(typeof input.collection === "string" ? `${method} ${input.collection}` : method);
  const g = group(did);
  if (!g.approver) throw new GroupSessionLostError(401, "invalid_token", "lapsed");
  if (method === "com.atproto.space.getRecord") return { value: { $type: "org.atgrp.about", displayName: g.name, description: "kept" } };
  if (!isAdmin(g, g.approver)) throw new GroupForbiddenError(403, "Forbidden", "no longer");
  if (method === "com.atproto.space.createSpace") return (g.space = true);
  const rkey = input.rkey as string;
  if (input.collection === "org.atgrp.about") return (g.name = (input.record as { displayName: string }).displayName);
  if (method === "com.atproto.space.putRecord") {
    if (!g.members.has(rkey) && !g.asked.delete(rkey)) throw new GroupHostError(400, "JoinRequestNotFound", "has not asked");
    return setMembers(g, new Map([...g.members, [rkey, (input.record as { roles: string[] }).roles]]));
  }
  setMembers(g, new Map([...g.members].filter(([m]) => m !== rkey)));
  if (g.approver === rkey) g.approver = null;
  return null;
}

/** Functions must reject, not throw, as the real async ones do. */
const later = <T>(run: () => unknown): Promise<T> => new Promise((resolve) => resolve(run() as T));

vi.mock("#/lib/atproto/group-host", () => ({
  groupHostUrl: () => "http://fake.host",
  describeGroupHost: () => later(() => (called("describeServer"), { did: "did:web:fake.host", handleDomain: ".fake.test" })),
  isAddressFree: (handle: string) => later(() => (called("checkAddress"), isFree(handle))),
  findGroupByHandle: (handle: string) => later(() => [...(host.groups as Map<string, Group>)].find(([, g]) => g.handle === handle)?.[0] ?? null),
  assertPersonMayCall: (did: string) =>
    later(() => {
      if (host.unscoped.has(did)) throw new AtprotoScopeError("rpc:org.atgrp.internal.createGroup");
    }),
  callHostAsPerson: (did: string, method: string, input: Record<string, unknown>) => later(() => asPerson(did, method, input)),
  callAsGroup: (did: string, method: string, call: { input?: Record<string, unknown> }) => later(() => asGroup(did, method, call)),
  authorizeGroupSession: (did: string, approver: string) =>
    later(() => {
      if (host.unscoped.has(approver)) throw new AtprotoScopeError("rpc:org.atgrp.internal.approveAuthorization");
      called("authorize");
      if (!group(did).members.has(approver)) throw new GroupHostError(403, "Forbidden", "you hold no role in this group");
      group(did).approver = approver;
    }),
  revokeGroupSession: (did: string) =>
    later(() => {
      called("revoke");
      const g = host.groups.get(did) as Group | undefined;
      if (g) g.approver = null;
    }),
}));

// --- database -------------------------------------------------------------

async function connectOrSkip() {
  const skip = (reason: string) => {
    process.stderr.write(`\nSKIPPING household group DB tests — ${reason}.\nRun them against the local dev stack with \`pnpm test:db\`.\n\n`);
    return null;
  };
  if (!process.env.DATABASE_URL) return skip("DATABASE_URL is not set");
  const db = (await import("#/lib/db")).getDb();
  try {
    await Promise.race([
      sql`select 1 from household_group limit 0`.execute(db),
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
const ANN = `did:test:ann-${RUN}`;
const BEN = `did:test:ben-${RUN}`;
const CAT = `did:test:cat-${RUN}`;
const PEOPLE = [ANN, BEN, CAT];

describe.skipIf(!db)("households as groups", () => {
  type Modules = typeof import("./lifecycle") &
    typeof import("./membership") &
    typeof import("./join") &
    typeof import("./group") &
    typeof import("./handle") &
    typeof import("./account-view");
  let m: Modules;

  async function clean(): Promise<void> {
    // household_member, household_group and household_invite cascade.
    await db!.deleteFrom("household").where("created_by_did", "in", PEOPLE).execute();
  }

  beforeEach(async () => {
    m = {
      ...(await import("./lifecycle")),
      ...(await import("./membership")),
      ...(await import("./join")),
      ...(await import("./group")),
      ...(await import("./handle")),
      ...(await import("./account-view")),
    };
    await clean();
    host.groups.clear();
    host.unscoped.clear();
    host.taken.clear();
    host.failNext.clear();
    host.calls.length = 0;
    host.nextDid = `did:plc:${ulid()
      .toLowerCase()
      .replaceAll(/[0189]/g, "a")
      .slice(0, 24)}`;
  });

  afterAll(async () => {
    if (db) await clean();
  });

  const create = (handle = "test-kitchen") => m.createHouseholdWithGroup({ did: ANN, sessionId: "no-session", name: "Test kitchen", handle });
  const theGroup = () => group(host.nextDid);
  const groupRow = (householdId: string) => db!.selectFrom("household_group").selectAll().where("household_id", "=", householdId).executeTakeFirst();
  const leave = (did: string, householdId: string) => m.leaveHouseholdAs({ did, sessionId: "no-session", activeHouseholdId: null }, householdId);

  /** Live members and their Postgres roles. */
  async function members(householdId: string): Promise<Record<string, string>> {
    const rows = await db!.selectFrom("household_member").select(["did", "role"]).where("household_id", "=", householdId).where("deleted_at", "is", null).execute();
    return Object.fromEntries(rows.map((r) => [r.did, r.role]));
  }

  async function invite(householdId: string, role: "owner" | "member" = "member", maxUses = 5): Promise<{ tokenHash: string }> {
    const tokenHash = `hash-${ulid()}`;
    await db!
      .insertInto("household_invite")
      .values({
        id: ulid(),
        household_id: householdId,
        created_by_did: ANN,
        role,
        token_hash: tokenHash,
        bound_to_did: null,
        max_uses: maxUses,
        expires_at: new Date(Date.now() + 60_000),
        status: "pending",
      })
      .execute();
    return { tokenHash };
  }
  const usesOf = async (key: { tokenHash: string }) =>
    (await db!.selectFrom("household_invite").select("uses").where("token_hash", "=", key.tokenHash).executeTakeFirstOrThrow()).uses;
  const join = (did: string, key: { tokenHash: string }) => m.joinByInvite({ did, sessionId: "no-session" }, key);

  /** A household made before groups: rows, and nothing on any host. */
  async function groupless(): Promise<string> {
    const id = ulid();
    await db!.insertInto("household").values({ id, name: "Old kitchen", created_by_did: ANN }).execute();
    await db!.insertInto("household_member").values({ household_id: id, did: ANN, role: "owner", invited_by_did: null }).execute();
    return id;
  }

  describe("creating", () => {
    it("makes the group, its space, and all three rows", async () => {
      const { id } = await create();
      expect(theGroup()).toMatchObject({ name: "Test kitchen", approver: ANN, space: true });
      expect(await members(id)).toEqual({ [ANN]: "owner" });
      expect(await groupRow(id)).toMatchObject({ group_did: host.nextDid, host: "http://fake.host", state: "active", authorized_by_did: ANN });
    });

    it("gives the group the handle that was picked, and shows it", async () => {
      const { id } = await create("smiths");
      expect(theGroup().handle).toBe("smiths.fake.test");
      expect(await m.readHouseholdAccount(id, ANN)).toMatchObject({ state: "active", handle: "smiths.fake.test" });
    });

    it("makes nothing when the handle is taken, whether that shows before or only at the last moment", async () => {
      host.taken.add("smiths.fake.test");
      expect(await m.resolveRefusals(() => create("smiths"))).toEqual({ status: "handle_taken" });
      expect(host.calls).not.toContain("org.atgrp.internal.createGroup");

      host.failNext.set("org.atgrp.internal.createGroup", new GroupHostError(400, "HandleTaken", "is taken"));
      expect(await m.resolveRefusals(() => create("jones"))).toEqual({ status: "handle_taken" });

      expect(host.groups.size).toBe(0);
      expect(await db!.selectFrom("household").select("id").where("created_by_did", "=", ANN).execute()).toEqual([]);
    });

    it("makes a first household only for someone in none", async () => {
      const first = { did: ANN, sessionId: "no-session", name: "First kitchen", handle: "first", first: true };
      const other = await groupless();
      await expect(m.createHouseholdWithGroup(first)).rejects.toBeInstanceOf(AlreadyInHouseholdError);
      expect(host.calls).toEqual([]);

      await db!.updateTable("household").set({ deleted_at: new Date() }).where("id", "=", other).execute();
      const { id } = await m.createHouseholdWithGroup(first);
      expect(await members(id)).toEqual({ [ANN]: "owner" });
    });

    it("does not take a handle another household has been promised", async () => {
      const other = await groupless();
      await db!.updateTable("household").set({ group_handle: "smiths.fake.test" }).where("id", "=", other).execute();
      expect(await m.resolveRefusals(() => create("smiths"))).toEqual({ status: "handle_taken" });
      expect(await m.checkHandle("smiths", other)).toEqual({ label: "smiths", domain: ".fake.test", available: true });
    });

    it("finds a free handle like one that is taken", async () => {
      for (const label of ["smiths", "smiths-2"]) host.taken.add(`${label}.fake.test`);
      expect(await m.findFreeHandle("smiths")).toEqual({ label: "smiths-3", domain: ".fake.test", available: true });
      for (const label of ["smiths-3", "smiths-4"]) host.taken.add(`${label}.fake.test`);
      expect((await m.findFreeHandle("smiths")).label).toMatch(/^smiths-[0-9a-f]{4}$/);
      const long = "l".repeat(63);
      host.taken.add(`${long}.fake.test`);
      expect((await m.findFreeHandle(long)).label).toBe(`${"l".repeat(61)}-2`);
    });

    it.each(["authorize", "com.atproto.space.createSpace"])("leaves no household and no group when %s fails", async (step) => {
      host.failNext.set(step, new GroupHostError(500, "Broken", "the host broke"));
      await expect(create()).rejects.toThrow("Your household wasn’t created. the host broke");
      expect(host.groups.size).toBe(0);
      expect(await db!.selectFrom("household").select("id").where("created_by_did", "=", ANN).execute()).toEqual([]);
    });

    it("leaves no household and no group when Postgres refuses", async () => {
      // Taken already, so the last insert breaks the unique group_did.
      const other = await groupless();
      await db!.insertInto("household_group").values({ household_id: other, group_did: host.nextDid, host: "x", authorized_by_did: ANN }).execute();
      await expect(create()).rejects.toThrow("Your household wasn’t created.");
      expect(host.groups.size).toBe(0);
      expect(await db!.selectFrom("household").select("id").where("created_by_did", "=", ANN).execute()).toEqual([{ id: other }]);
    });

    it("still reports the first failure when clean-up fails too", async () => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      host.failNext.set("authorize", new GroupHostError(500, "Broken", "the host broke"));
      host.failNext.set("org.atgrp.internal.deleteGroup", new GroupHostError(500, "Broken", "still broken"));
      await expect(create()).rejects.toThrow("the host broke");
      expect(logged.mock.calls.flat().join(" ")).toContain(host.nextDid);
      logged.mockRestore();
    });

    it("asks for a new sign-in before anything is made", async () => {
      host.unscoped.add(ANN);
      expect(await m.resolveRefusals(create)).toEqual({ status: "reauth_required", missingScope: "rpc:org.atgrp.internal.createGroup" });
      expect(host.calls).toEqual([]);
    });
  });

  describe("joining", () => {
    it.each([
      ["member", ["member"]],
      ["owner", ["admin", "member"]],
    ] as const)("admits an invited %s to both", async (role, roles) => {
      const { id } = await create();
      const key = await invite(id, role);
      await join(BEN, key);
      expect(theGroup().members.get(BEN)).toEqual(roles);
      expect(await members(id)).toEqual({ [ANN]: "owner", [BEN]: role });
      expect(await usesOf(key)).toBe(1);
    });

    it("is idempotent, even with the invite used up", async () => {
      const { id, name } = await create();
      const key = await invite(id, "member", 1);
      await join(BEN, key);
      expect(await join(BEN, key)).toEqual({ householdId: id, name });
      expect(await usesOf(key)).toBe(1);
    });

    it("can be retried after the host admitted them and the rest failed", async () => {
      const { id } = await create();
      const key = await invite(id);
      theGroup().members.set(BEN, ["member"]);
      await join(BEN, key);
      expect(await members(id)).toMatchObject({ [BEN]: "member" });
    });

    it("keeps the invite when the joiner must sign in again", async () => {
      const { id } = await create();
      const key = await invite(id, "member", 1);
      host.unscoped.add(BEN);
      expect(await m.resolveRefusals(() => join(BEN, key))).toMatchObject({ status: "reauth_required" });
      expect(await usesOf(key)).toBe(0);
      host.unscoped.clear();
      await join(BEN, key);
      expect(await members(id)).toMatchObject({ [BEN]: "member" });
    });

    it("keeps the invite when the household needs an owner, and records that it does", async () => {
      const { id } = await create();
      const key = await invite(id);
      theGroup().approver = null;
      expect(await m.resolveRefusals(() => join(BEN, key))).toEqual({ status: "needs_reauth" });
      expect((await groupRow(id))?.state).toBe("needs_reauth");
      expect(await usesOf(key)).toBe(0);
      await m.reconnectAs(ANN, id);
      await join(BEN, key);
      expect(await members(id)).toMatchObject({ [BEN]: "member" });
    });

    it("gives the last use of an invite to one person, and the other no way in", async () => {
      const { id } = await create();
      const key = await invite(id, "member", 1);
      const results = await Promise.allSettled([join(BEN, key), join(CAT, key)]);
      expect(new Set(results.map((r) => r.status))).toEqual(new Set(["fulfilled", "rejected"]));
      expect(new Set(theGroup().members.keys())).toEqual(new Set(Object.keys(await members(id))));
      expect(theGroup().members.size).toBe(2);
    });
  });

  describe("leaving, removing and changing roles", () => {
    /** Ann (who authorised), Ben as `role`. */
    async function pair(role: "owner" | "member"): Promise<string> {
      const { id } = await create();
      await join(BEN, await invite(id, role));
      return id;
    }

    /** Postgres and the host hold the same people in the same roles. */
    async function expectMirrored(id: string, expected: Record<string, "owner" | "member">): Promise<void> {
      expect(await members(id)).toEqual(expected);
      expect(Object.fromEntries([...theGroup().members].map(([did, roles]) => [did, roles.includes("admin") ? "owner" : "member"]))).toEqual(expected);
    }

    it("promotes and demotes", async () => {
      const id = await pair("member");
      await m.setMemberRoleAs(ANN, id, BEN, "owner");
      await expectMirrored(id, { [ANN]: "owner", [BEN]: "owner" });
      await m.setMemberRoleAs(ANN, id, BEN, "member");
      await expectMirrored(id, { [ANN]: "owner", [BEN]: "member" });
      expect((await groupRow(id))?.state).toBe("active");
    });

    it("removes and lets back in", async () => {
      const id = await pair("member");
      await m.removeMemberAs(ANN, id, BEN);
      await expectMirrored(id, { [ANN]: "owner" });
      await join(BEN, await invite(id));
      await expectMirrored(id, { [ANN]: "owner", [BEN]: "member" });
    });

    it("lets a member leave without touching the household's account", async () => {
      const id = await pair("member");
      await leave(BEN, id);
      await expectMirrored(id, { [ANN]: "owner" });
      expect((await groupRow(id))?.state).toBe("active");
    });

    it("puts out someone who was let into the group while they were being removed", async () => {
      const id = await pair("member");
      host.failNext.set("com.atproto.space.deleteRecord org.atgrp.membership", new GroupHostError(500, "Broken", "x"));
      await expect(m.removeMemberAs(ANN, id, BEN)).rejects.toThrow("x");
      // Removed here, and still in the group: what losing that race leaves.
      await db!.updateTable("household_member").set({ deleted_at: new Date() }).where("household_id", "=", id).where("did", "=", BEN).execute();
      await m.undoAdmission(id, BEN);
      await expectMirrored(id, { [ANN]: "owner" });
    });

    it("finishes leaving when an earlier try only left the group", async () => {
      const id = await pair("member");
      theGroup().members.delete(BEN);
      await leave(BEN, id);
      await expectMirrored(id, { [ANN]: "owner" });
    });

    it("only owners may remove or change roles", async () => {
      const id = await pair("member");
      host.calls.length = 0;
      await expect(m.removeMemberAs(BEN, id, ANN)).rejects.toMatchObject({ code: "insufficient_role" });
      await expect(m.setMemberRoleAs(BEN, id, BEN, "owner")).rejects.toMatchObject({ code: "insufficient_role" });
      await expect(m.renameHouseholdAs(BEN, id, "Mine")).rejects.toMatchObject({ code: "insufficient_role" });
      await expect(m.reconnectAs(BEN, id)).rejects.toMatchObject({ code: "insufficient_role" });
      expect(host.calls).toEqual([]);
    });

    it("keeps the last owner, whichever side notices", async () => {
      const id = await pair("member");
      host.calls.length = 0;
      await expect(leave(ANN, id)).rejects.toBeInstanceOf(LastOwnerError);
      await expect(m.setMemberRoleAs(ANN, id, ANN, "member")).rejects.toBeInstanceOf(LastOwnerError);
      expect(host.calls).toEqual([]);

      // Postgres thinks Ben is an owner; the host knows better.
      await db!.updateTable("household_member").set({ role: "owner" }).where("household_id", "=", id).where("did", "=", BEN).execute();
      await expect(m.resolveRefusals(() => leave(ANN, id))).rejects.toBeInstanceOf(LastOwnerError);
      expect(await members(id)).toHaveProperty([ANN]);
    });

    it("needs an owner to reconnect after the authorising owner leaves", async () => {
      const id = await pair("owner");
      await leave(ANN, id);
      await expectMirrored(id, { [BEN]: "owner" });
      expect(await groupRow(id)).toMatchObject({ state: "needs_reauth", authorized_by_did: ANN });

      expect(await m.resolveRefusals(() => m.renameHouseholdAs(BEN, id, "Ben’s"))).toEqual({ status: "needs_reauth" });
      expect(await m.resolveRefusals(() => m.reconnectAs(BEN, id))).toEqual({ status: "ok" });
      expect(await groupRow(id)).toMatchObject({ state: "active", authorized_by_did: BEN });
      await m.renameHouseholdAs(BEN, id, "Ben’s");
      expect(theGroup().name).toBe("Ben’s");
    });

    it("needs an owner to reconnect after the authorising owner demotes themselves", async () => {
      const id = await pair("owner");
      await m.setMemberRoleAs(ANN, id, ANN, "member");
      await expectMirrored(id, { [ANN]: "member", [BEN]: "owner" });
      expect((await groupRow(id))?.state).toBe("needs_reauth");
    });

    it.each(["demotes", "removes"])("takes over the account when another owner %s the authorising one", async (how) => {
      const id = await pair("owner");
      if (how === "demotes") await m.setMemberRoleAs(BEN, id, ANN, "member");
      else await m.removeMemberAs(BEN, id, ANN);
      await expectMirrored(id, how === "demotes" ? { [ANN]: "member", [BEN]: "owner" } : { [BEN]: "owner" });
      expect(await groupRow(id)).toMatchObject({ state: "active", authorized_by_did: BEN });
      expect(theGroup().approver).toBe(BEN);
    });

    it.each([new GroupSessionLostError(401, "invalid_token", "x"), new GroupForbiddenError(403, "Forbidden", "x")])(
      "records a refused session ($error) and changes nothing",
      async (refusal) => {
        const id = await pair("member");
        host.failNext.set("com.atproto.space.putRecord org.atgrp.membership", refusal);
        expect(await m.resolveRefusals(() => m.setMemberRoleAs(ANN, id, BEN, "owner"))).toEqual({ status: "needs_reauth" });
        expect((await groupRow(id))?.state).toBe("needs_reauth");
        expect(await members(id)).toMatchObject({ [BEN]: "member" });
      },
    );

    it("does not blame the session when the host is down", async () => {
      const id = await pair("member");
      host.failNext.set("com.atproto.space.putRecord org.atgrp.membership", new GroupHostError(0, "Unreachable", "can’t be reached"));
      await expect(m.resolveRefusals(() => m.setMemberRoleAs(ANN, id, BEN, "owner"))).rejects.toThrow("can’t be reached");
      expect((await groupRow(id))?.state).toBe("active");
    });
  });

  it("renames the group with the household", async () => {
    const { id } = await create();
    await m.renameHouseholdAs(ANN, id, "The lake house");
    expect(theGroup().name).toBe("The lake house");
    expect((await db!.selectFrom("household").select("name").where("id", "=", id).executeTakeFirst())?.name).toBe("The lake house");
  });

  it("signs out of the group when the household is deleted, and leaves the group standing", async () => {
    const { id } = await create();
    await m.deleteHouseholdAs(ANN, id);
    expect(theGroup().approver).toBeNull();
    expect((await groupRow(id))?.state).toBe("needs_reauth");
    expect(await members(id)).toEqual({});
  });

  it("never calls the host for a household with no group", async () => {
    const id = await groupless();
    await join(BEN, await invite(id));
    await m.setMemberRoleAs(ANN, id, BEN, "owner");
    await m.setMemberRoleAs(BEN, id, ANN, "member");
    await m.renameHouseholdAs(BEN, id, "Older kitchen");
    await join(CAT, await invite(id));
    await m.removeMemberAs(BEN, id, CAT);
    await leave(ANN, id);
    expect(await members(id)).toEqual({ [BEN]: "owner" });
    await m.deleteHouseholdAs(BEN, id);
    expect(host.calls).toEqual([]);
  });
});
