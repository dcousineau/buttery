import { type Kysely, sql } from "kysely";
import type { DB } from "#/db/types";
import { getDb, getPool } from "#/lib/db";
import { HOUSEHOLD_NAME_MAX } from "#/lib/household-name";
import { assertPersonMayCall, authorizeGroupSession, callHostAsPerson, describeGroupHost, findGroupByHandle } from "#/lib/atproto/group-host";
import { GroupHostError } from "#/lib/atproto/group-host-errors";
import { AtprotoScopeError } from "#/lib/atproto/recipe-writes";
import type { PersonHostMethod } from "#/lib/atproto/scopes";
import { assertMember, loadLiveMembership } from "../authz";
import { catchUp, markBoxStale } from "./box-sync";
import { markCollectionsStale } from "./collection-sync";
import type { Role } from "./errors";
import { type GroupRef, callAsHousehold, createHouseholdSpace, loadHouseholdGroup, putGroupMembership, recordHouseholdGroup, startGroup } from "./group";
import { MEMBERSHIP_NSID, groupHandle, membersSpaceRef } from "./group-mapping";

/**
 * Give households made before groups existed what every newer one has: a group, a
 * household space, memberships, and records for the recipe box and collections
 * (spaces plan §6.5). Run by `scripts/migrate-households.ts`.
 *
 * It acts through the sessions Buttery already stores. An owner's starts the group
 * and signs Buttery in to it; the host admits only someone who asked, so each other
 * member's is needed to join them. Someone whose session cannot do that is
 * reported, never worked around, and a later run takes them.
 *
 * Nothing marks how far a run got, because every step can see for itself:
 * - No `household_group` row: the group may still exist, from a run that stopped
 *   before the row. Its handle follows from the household's id, so it is found
 *   and used, not made again.
 * - The row and "these rows owe a write" commit together. From then on this is an
 *   ordinary household that is behind, and either the app or the next run writes
 *   what is still `stale`.
 * - Who has been admitted is read from the group.
 *
 * Of rows that were here before, only the space index columns change (`rkey`,
 * `publish_state` and the like).
 */

const OWNER_CALLS = ["org.atgrp.internal.createGroup", "org.atgrp.internal.approveAuthorization"] as const satisfies readonly PersonHostMethod[];
const MEMBER_CALLS = ["org.atgrp.requestJoin"] as const satisfies readonly PersonHostMethod[];

/** Any number, as long as nothing else takes the same advisory lock. */
const RUN_LOCK = 2_600_065;

export interface MigrationOptions {
  /** Say what would happen, from Postgres alone. Writes nothing and calls no server. */
  dryRun: boolean;
  /** Only this household. */
  householdId?: string;
  print: (line: string) => void;
}

/**
 * - `finished` — this run did something, and nothing is left but `waiting` members.
 * - `unchanged` — there was nothing to do, `waiting` members aside.
 * - `skipped` — an owner has to act in the app first.
 * - `failed` — something went wrong. Running again carries on from there.
 */
export type Outcome = "finished" | "unchanged" | "skipped" | "failed";

export interface HouseholdReport {
  id: string;
  outcome: Outcome;
  /** Members not in the group, because their session cannot ask to join. */
  waiting: string[];
}

/** An owner has to do something before this household can go on. */
class NeedsAnOwner extends Error {}

interface Household {
  id: string;
  name: string;
}

interface Person {
  did: string;
  role: Role;
  label: string;
}

export async function migrateHouseholds({ dryRun, householdId, print }: MigrationOptions): Promise<HouseholdReport[]> {
  const households = await getDb()
    .selectFrom("household")
    .select(["id", "name"])
    .where("deleted_at", "is", null)
    .$if(householdId !== undefined, (qb) => qb.where("id", "=", householdId as string))
    .orderBy("created_at")
    .orderBy("id")
    .execute();
  if (householdId !== undefined && households.length === 0) throw new Error(`There is no household ${householdId}, or it was deleted.`);

  const each = async (migrate: typeof migrateOne) => {
    const reports: HouseholdReport[] = [];
    for (const household of households) {
      print(`\n${household.name} (${household.id})`);
      reports.push(await migrate(household, (line) => print(`  ${line}`)));
    }
    return reports;
  };
  if (dryRun) return each(previewOne);

  return aloneInPostgres(async () => {
    // With the host down every household would fail alike.
    await describeGroupHost();
    return each(migrateOne);
  });
}

/** Two runs at once would write the same records twice. */
async function aloneInPostgres<T>(run: () => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    const { rows } = await client.query<{ locked: boolean }>("select pg_try_advisory_lock($1) as locked", [RUN_LOCK]);
    if (!rows[0].locked) throw new Error("Another run is already migrating households.");
    try {
      return await run();
    } finally {
      await client.query("select pg_advisory_unlock($1)", [RUN_LOCK]);
    }
  } finally {
    client.release();
  }
}

// --- one household --------------------------------------------------------

type Print = (line: string) => void;

async function migrateOne(household: Household, print: Print): Promise<HouseholdReport> {
  const waiting: string[] = [];
  const report = (outcome: Outcome): HouseholdReport => ({ id: household.id, outcome, waiting });
  try {
    const existing = await loadHouseholdGroup(household.id);
    if (existing?.state === "needs_reauth") throw new NeedsAnOwner("its account is disconnected; an owner must press Reconnect in household settings");

    const group = existing ?? (await giveGroup(household, print));
    const admitted = await admitMembers(group, waiting, print);
    const written = await writeContent(household.id, print);

    if (!admitted.ok || !written.ok) return report("failed");
    const changed = !existing || admitted.count > 0 || written.count > 0;
    print(changed ? "done" : "nothing to do");
    return report(changed ? "finished" : "unchanged");
  } catch (err) {
    if (err instanceof NeedsAnOwner) {
      print(`SKIPPED: ${err.message}`);
      return report("skipped");
    }
    print(`FAILED: ${reason(err)}`);
    return report("failed");
  }
}

async function giveGroup(household: Household, print: Print): Promise<GroupRef> {
  const owners = await usableOwners(household.id);
  const { groupDid, isNew } = await findOrStartGroup(household, owners[0]);
  const approver = await signInToGroup(groupDid, owners);
  print(`${isNew ? "started" : "found the unfinished"} group ${groupDid}, signed in through ${approver.label}`);

  try {
    await createHouseholdSpace(groupDid);
  } catch (err) {
    // An earlier run got this far.
    if (!(err instanceof GroupHostError && err.error === "SpaceAlreadyExists")) throw err;
  }

  await getDb()
    .transaction()
    .execute(async (trx) => {
      await assertMember(approver.did, household.id, "owner", (did, id) => loadLiveMembership(did, id, trx));
      await recordHouseholdGroup(trx, household.id, groupDid, approver.did);
      await oweDrafts(trx, household.id);
    });
  const group = await loadHouseholdGroup(household.id);
  if (!group) throw new Error("The household's group was not recorded.");
  return group;
}

/** The owners whose stored session can start a group and sign Buttery in to it. */
async function usableOwners(householdId: string): Promise<Person[]> {
  const owners = (await livePeople(householdId)).filter((person) => person.role === "owner");
  if (owners.length === 0) throw new NeedsAnOwner("it has no owner");
  const usable: Person[] = [];
  let failure: Error | undefined;
  for (const owner of owners) {
    try {
      await assertPersonMayCall(owner.did, OWNER_CALLS);
      usable.push(owner);
    } catch (err) {
      if (!(err instanceof AtprotoScopeError)) failure ??= err instanceof Error ? err : new Error(String(err));
    }
  }
  if (usable.length > 0) return usable;
  // Their server being down says nothing about their session.
  if (failure) throw failure;
  throw new NeedsAnOwner(noOwnerSession(owners));
}

async function findOrStartGroup(household: Household, founder: Person): Promise<{ groupDid: string; isNew: boolean }> {
  const { handleDomain } = await describeGroupHost();
  const found = await findGroupByHandle(groupHandle(household.id, handleDomain));
  if (found) return { groupDid: found, isNew: false };
  return { groupDid: await startGroup(household.id, founder.did, groupName(household.name)), isNew: true };
}

/** Names could once be longer than a group's, which holds 64 graphemes. The household keeps its own. */
function groupName(name: string): string {
  const graphemes = Array.from(new Intl.Segmenter().segment(name), ({ segment }) => segment);
  return graphemes.length <= HOUSEHOLD_NAME_MAX ? name : `${graphemes.slice(0, HOUSEHOLD_NAME_MAX - 1).join("")}…`;
}

/** A group an earlier run started has only its founder in it, who may not be the first owner now. */
async function signInToGroup(groupDid: string, owners: readonly Person[]): Promise<Person> {
  for (const owner of owners) {
    try {
      await authorizeGroupSession(groupDid, owner.did);
      return owner;
    } catch (err) {
      if (!(err instanceof GroupHostError && err.status === 403)) throw err;
    }
  }
  throw new Error(`The group ${groupDid} already has this household's handle, but none of its owners with a usable session is in it.`);
}

/** Every row not yet in the space owes it a write. Locks rows in the order the app does. */
async function oweDrafts(trx: Kysely<DB>, householdId: string): Promise<void> {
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

/** Join everyone who is not in the group yet. One person's trouble does not hold up the rest. */
async function admitMembers(group: GroupRef, waiting: string[], print: Print): Promise<{ ok: boolean; count: number }> {
  const { records } = await callAsHousehold<{ records: { rkey: string }[] }>(group, "com.atproto.space.listRecords", {
    params: { space: membersSpaceRef(group.groupDid), repo: group.groupDid, collection: MEMBERSHIP_NSID, limit: "1000" },
  });
  const inGroup = new Set(records.map((record) => record.rkey));

  let ok = true;
  let count = 0;
  for (const person of await livePeople(group.householdId)) {
    if (inGroup.has(person.did)) continue;
    try {
      await callHostAsPerson(person.did, "org.atgrp.requestJoin", { group: group.groupDid });
      // Read again: they may have left, or changed role, since the list was made.
      const membership = await loadLiveMembership(person.did, group.householdId);
      if (!membership) continue;
      await putGroupMembership(group, person.did, asRole(membership.role), membership.joined_at);
      count++;
      print(`${person.label} joined the group as ${membership.role}`);
    } catch (err) {
      if (err instanceof AtprotoScopeError) {
        waiting.push(person.did);
        print(`WAITING: ${person.label} has to sign in to Buttery again before they can join the group; until then they are a member in Buttery only`);
      } else {
        ok = false;
        print(`FAILED: ${person.label} could not join the group: ${reason(err)}`);
      }
    }
  }
  return { ok, count };
}

/** Write what is owed, a round at a time, until it is all there or a round gets nowhere. */
async function writeContent(householdId: string, print: Print): Promise<{ ok: boolean; count: number }> {
  // A change made while the group was being recorded can have left a draft.
  await getDb()
    .transaction()
    .execute((trx) => oweDrafts(trx, householdId));

  const before = await contentLeft(householdId);
  let left = before;
  for (;;) {
    if (left.total === 0) break;
    try {
      await catchUp(householdId);
    } catch (err) {
      throw new Error(`stopped with ${describe(await contentLeft(householdId))} still to write: ${reason(err)}`, { cause: err });
    }
    const now = await contentLeft(householdId);
    if (now.total >= left.total) break;
    left = now;
    if (left.total > 0) print(`${before.total - left.total} of ${before.total} records written`);
  }

  const count = before.total - left.total;
  if (count > 0) print(`wrote ${describe({ recipes: before.recipes - left.recipes, collections: before.collections - left.collections })}`);
  if (left.total > 0) print(`FAILED: ${describe(left)} could not be written; the reasons are logged above`);
  return { ok: left.total === 0, count };
}

// --- dry run --------------------------------------------------------------

async function previewOne(household: Household, print: Print): Promise<HouseholdReport> {
  const report = (outcome: Outcome, waiting: string[] = []): HouseholdReport => ({ id: household.id, outcome, waiting });
  const group = await loadHouseholdGroup(household.id);
  const left = await contentLeft(household.id);
  if (group) {
    if (group.state === "needs_reauth") {
      print("would skip: its account is disconnected; an owner must press Reconnect in household settings");
      return report("skipped");
    }
    print(left.total > 0 ? `would write ${describe(left)}` : "already has a group, and nothing left to write");
    print("would check with the host that every member is in the group");
    return report(left.total > 0 ? "finished" : "unchanged");
  }

  const people = await livePeople(household.id);
  const owners = people.filter((person) => person.role === "owner");
  const usable: Person[] = [];
  for (const owner of owners) if (await looksAble(owner.did, OWNER_CALLS)) usable.push(owner);
  if (usable.length === 0) {
    print(`would skip: ${owners.length === 0 ? "it has no owner" : noOwnerSession(owners)}`);
    return report("skipped");
  }

  print(`would start a group and its household space through ${usable[0].label}`);
  if (groupName(household.name) !== household.name) print(`would name the group "${groupName(household.name)}"; the household keeps its longer name`);
  const waiting: string[] = [];
  for (const person of people) {
    if (person.did === usable[0].did) continue;
    if (await looksAble(person.did, MEMBER_CALLS)) {
      print(`would join ${person.label} as ${person.role}`);
    } else {
      waiting.push(person.did);
      print(`would leave ${person.label} out of the group until they sign in to Buttery again`);
    }
  }
  print(`would write ${describe(left)}`);
  return report("finished", waiting);
}

/**
 * Whether the stored session was granted these calls. Only a real run can tell if
 * it still works: asking could refresh it, which is a write.
 */
async function looksAble(did: string, methods: readonly PersonHostMethod[]): Promise<boolean> {
  const row = await getDb().selectFrom("atproto_oauth_session").select("value").where("key", "=", did).executeTakeFirst();
  if (!row) return false;
  const { tokenSet } = JSON.parse(row.value) as { tokenSet?: { scope?: string } };
  const granted = new Set(tokenSet?.scope?.split(" "));
  return methods.every((method) => granted.has(`rpc:${method}?aud=*`));
}

// --- shared reads ---------------------------------------------------------

const asRole = (role: string): Role => (role === "owner" ? "owner" : "member");

async function livePeople(householdId: string): Promise<Person[]> {
  const rows = await getDb()
    .selectFrom("household_member as hm")
    .leftJoin("user as u", "u.did", "hm.did")
    .select(["hm.did", "hm.role", "u.handle"])
    .where("hm.household_id", "=", householdId)
    .where("hm.deleted_at", "is", null)
    .where("hm.tombstoned", "=", false)
    .orderBy("hm.joined_at")
    .orderBy("hm.did")
    .execute();
  return rows.map((row) => ({ did: row.did, role: asRole(row.role), label: row.handle ?? row.did }));
}

/** Recipes and collections the space does not have in their latest form. */
async function contentLeft(householdId: string): Promise<{ recipes: number; collections: number; total: number }> {
  const count = sql<number>`count(*)::int`.as("n");
  const recipes = await getDb()
    .selectFrom("household_recipe")
    .select(count)
    .where("household_id", "=", householdId)
    .where("publish_state", "!=", "synced")
    .executeTakeFirstOrThrow();
  const collections = await getDb()
    .selectFrom("recipe_collection")
    .select(count)
    .where("household_id", "=", householdId)
    .where("publish_state", "!=", "synced")
    .executeTakeFirstOrThrow();
  return { recipes: recipes.n, collections: collections.n, total: recipes.n + collections.n };
}

const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
const describe = ({ recipes, collections }: { recipes: number; collections: number }) => `${plural(recipes, "recipe")} and ${plural(collections, "collection")}`;
const noOwnerSession = (owners: readonly Person[]) =>
  `no owner has a session that can start a group; one of them must sign in to Buttery again (${owners.map((owner) => owner.label).join(", ")})`;
const reason = (err: unknown) => (err instanceof Error ? err.message : String(err));
