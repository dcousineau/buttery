import { type Kysely, sql } from "kysely";
import type { DB } from "#/db/types";
import type { ConvertedHousehold } from "#/lib/api/types";
import { getDb, getPool } from "#/lib/db";
import { suggestHandleLabel } from "#/lib/household-handle";
import { HOUSEHOLD_NAME_MAX } from "#/lib/household-name";
import { assertPersonMayCall, authorizeGroupSession, describeGroupHost } from "#/lib/atproto/group-host";
import { GroupHostError } from "#/lib/atproto/group-host-errors";
import { AtprotoScopeError } from "#/lib/atproto/recipe-writes";
import type { PersonHostMethod } from "#/lib/atproto/scopes";
import { assertMember, loadLiveMembership } from "../authz";
import { catchUp, markBoxStale } from "./box-sync";
import { markCollectionsStale } from "./collection-sync";
import { HandleTakenError, HouseholdAccountError, HouseholdError, type Role } from "./errors";
import { type GroupRef, callAsHousehold, createHouseholdSpace, findUnfinishedGroup, loadHouseholdGroup, recordHouseholdGroup, startGroup } from "./group";
import { MEMBERSHIP_NSID, membersSpaceRef } from "./group-mapping";
import { findFreeHandle, isHandleFree } from "./handle";
import { admitMember, hasGranted } from "./join";

/**
 * Give households made before groups existed what every newer one has: a group, a
 * household space, memberships, and records for the recipe box and collections
 * (spaces plan §6.5). Two ways in: {@link migrateHouseholds}, run by
 * `scripts/migrate-households.ts`, and {@link convertHouseholdAs}, for an owner who
 * does it from the household's settings and picks the handle.
 *
 * It acts through the sessions Buttery already stores. An owner's starts the group
 * and signs Buttery in to it; the host admits only someone who asked, so each other
 * member's is needed to join them. Someone whose session cannot do that is
 * reported, never worked around, and joins when they next open the household with
 * a session that can (`joinIfWaiting`), or in a later run.
 *
 * Nothing marks how far a run got, because every step can see for itself:
 * - No `household_group` row: the group may still exist, from a run that stopped
 *   before the row. The handle was written to `household.group_handle` before the
 *   group was asked for, so it is found by that and used, not made again.
 * - The row and "these rows owe a write" commit together. From then on this is an
 *   ordinary household that is behind, and either the app or the next run writes
 *   what is still `stale`.
 * - Who has been admitted is read from the group.
 *
 * Of rows that were here before, only `group_handle` and the space index columns
 * change (`rkey`, `publish_state` and the like).
 */

const OWNER_CALLS = ["org.atgrp.internal.createGroup", "org.atgrp.internal.approveAuthorization"] as const satisfies readonly PersonHostMethod[];
const MEMBER_CALLS = ["org.atgrp.requestJoin"] as const satisfies readonly PersonHostMethod[];

/** Any number, as long as nothing else takes the same advisory lock. */
export const RUN_LOCK = 2_600_065;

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
  group_handle: string | null;
}

interface Person {
  did: string;
  role: Role;
  label: string;
}

export async function migrateHouseholds({ dryRun, householdId, print }: MigrationOptions): Promise<HouseholdReport[]> {
  const households = await getDb()
    .selectFrom("household")
    .select(["id", "name", "group_handle"])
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
const aloneInPostgres = <T>(run: () => Promise<T>) => withLock("$1::bigint", [RUN_LOCK], new Error("Another run is already migrating households."), run);

/** How long to wait for someone else who is converting the same household, and how often to look. */
const TURN_MS = 20_000;
const LOOK_AGAIN_MS = 250;

/**
 * The script and an owner, or two owners, would each make this household a group.
 * The second waits for the first, and `run` then finds what the first left. Refusing
 * at once would leave an error on their screen that is out of date a second later.
 */
async function aloneWith<T>(householdId: string, run: () => Promise<T>): Promise<T> {
  const busy = new HouseholdAccountError("This household is being converted already. Try again in a minute.");
  const giveUpAt = Date.now() + TURN_MS;
  for (;;) {
    try {
      return await withLock("$1::int, hashtext($2)", [RUN_LOCK, householdId], busy, run);
    } catch (err) {
      if (err !== busy || Date.now() > giveUpAt) throw err;
    }
    // No connection is held while waiting: the one being waited for needs some.
    await new Promise((resolve) => setTimeout(resolve, LOOK_AGAIN_MS));
  }
}

async function withLock<T>(key: string, args: unknown[], busy: Error, run: () => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    const { rows } = await client.query<{ locked: boolean }>(`select pg_try_advisory_lock(${key}) as locked`, args);
    if (!rows[0].locked) throw busy;
    try {
      return await run();
    } finally {
      await client.query(`select pg_advisory_unlock(${key})`, args);
    }
  } finally {
    client.release();
  }
}

// --- one household, by one of its owners ----------------------------------

/**
 * Convert one old household as `did`, one of its owners, under the handle label they
 * picked. Uses the group an earlier try made, if there is one, whatever its handle.
 * Returns once the household has its account and everyone who can join has; the
 * recipe box and collections are written after that.
 */
export async function convertHouseholdAs(did: string, householdId: string, label: string): Promise<ConvertedHousehold> {
  await assertMember(did, householdId, "owner");
  // Theirs is the session this is done with, so theirs is the one to ask about.
  await assertPersonMayCall(did, OWNER_CALLS);

  const converted = aloneWith(householdId, async () => {
    if (await loadHouseholdGroup(householdId)) throw new HouseholdAccountError("This household has its account already. Reload the page to see it.");
    const household = await readHousehold(householdId);
    // The others matter only for finishing a group one of them started.
    const owners = await usableOwners(householdId, did);
    const { group, handle } = await giveGroup(household, owners, label, () => {});

    const failed = (err: unknown) => console.error(`[household] ${householdId} was converted, but not all of it is written yet:`, err);
    void writeContent(householdId, () => {}).catch(failed);

    const { waiting, failed: notJoined } = await admitMembers(group, () => {});
    return { handle, waiting: waiting.map((person) => person.label), failed: notJoined.map((person) => person.label) };
  });
  return converted.catch((err: unknown) => {
    if (err instanceof HouseholdError || err instanceof AtprotoScopeError || err instanceof GroupHostError) throw err;
    // The rest, such as Postgres's own words, is for the log.
    console.error(`[household] converting ${householdId} failed:`, err);
    throw new HouseholdAccountError("Something went wrong while converting this household. Everything in it is still here. Try again.", { cause: err });
  });
}

// --- one household --------------------------------------------------------

type Print = (line: string) => void;

async function migrateOne(household: Household, print: Print): Promise<HouseholdReport> {
  const waiting: string[] = [];
  const report = (outcome: Outcome): HouseholdReport => ({ id: household.id, outcome, waiting });
  try {
    const existing = await loadHouseholdGroup(household.id);
    if (existing?.state === "needs_reauth") throw new NeedsAnOwner("its account is disconnected; an owner must press Reconnect in household settings");

    const group =
      existing ??
      (await aloneWith(household.id, async () => {
        // An owner may have converted it, or tried to, since this run read it.
        const recorded = await loadHouseholdGroup(household.id);
        return recorded ?? (await giveGroup(await readHousehold(household.id), await usableOwners(household.id), null, print)).group;
      }));
    const admitted = await admitMembers(group, print);
    waiting.push(...admitted.waiting.map((person) => person.did));
    const written = await writeContent(household.id, print);

    if (admitted.failed.length > 0 || !written.ok) return report("failed");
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

/** `label` is the handle an owner picked, or null to make one from the household's name. */
async function giveGroup(household: Household, owners: readonly Person[], label: string | null, print: Print): Promise<{ group: GroupRef; handle: string }> {
  const { groupDid, handle, isNew } = await findOrStartGroup(household, owners[0], label);
  const approver = await signInToGroup(groupDid, owners);
  print(`${isNew ? "started" : "found the unfinished"} group @${handle} (${groupDid}), signed in through ${approver.label}`);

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
      await trx.updateTable("household").set({ group_handle: handle }).where("id", "=", household.id).execute();
      await oweDrafts(trx, household.id);
    });
  const group = await loadHouseholdGroup(household.id);
  if (!group) throw new Error("The household's group was not recorded.");
  return { group, handle };
}

/** The owners whose stored session can start a group and sign Buttery in to it, `first` before the rest. */
async function usableOwners(householdId: string, first?: string): Promise<Person[]> {
  const all = (await livePeople(householdId)).filter((person) => person.role === "owner");
  const owners = [...all.filter((owner) => owner.did === first), ...all.filter((owner) => owner.did !== first)];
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

/** How often to look for another handle when someone takes the one just found. */
const HANDLE_TRIES = 3;

async function findOrStartGroup(household: Household, founder: Person, label: string | null): Promise<{ groupDid: string; handle: string; isNew: boolean }> {
  const found = await findUnfinishedGroup(household);
  if (found) return { ...found, isNew: false };

  const { handleDomain } = await describeGroupHost();
  if (label !== null) {
    const handle = `${label}${handleDomain}`;
    if (!(await isHandleFree(handle, household.id))) throw new HandleTakenError();
    return { groupDid: await startIntended(household, handle, founder), handle, isNew: true };
  }
  for (let attempt = 1; ; attempt++) {
    const free = await findFreeHandle(suggestHandleLabel(household.name), household.id);
    const handle = `${free.label}${free.domain}`;
    try {
      if (!free.available) throw new HandleTakenError(`No free handle was found for this household; the last one tried was @${handle}.`);
      return { groupDid: await startIntended(household, handle, founder), handle, isNew: true };
    } catch (err) {
      if (!(err instanceof HandleTakenError) || attempt === HANDLE_TRIES) throw err;
    }
  }
}

/**
 * Write down the handle, then make the group. In that order: a run that stops right
 * after the host made it can then find it. When the host certainly made nothing, the
 * handle is given up again, or a later run would take whoever has it for this
 * household's group.
 */
async function startIntended(household: Household, handle: string, founder: Person): Promise<string> {
  await setHandle(household.id, handle);
  try {
    return await startGroup(handle, founder.did, groupName(household.name));
  } catch (err) {
    const refused = err instanceof HandleTakenError || err instanceof AtprotoScopeError || (err instanceof GroupHostError && err.status >= 400 && err.status < 500);
    if (refused) await setHandle(household.id, null);
    throw err;
  }
}

async function setHandle(householdId: string, handle: string | null): Promise<void> {
  try {
    await getDb().updateTable("household").set({ group_handle: handle }).where("id", "=", householdId).execute();
  } catch (err) {
    // Another household wrote it down since it was found free.
    if ((err as { constraint?: string }).constraint === "household_group_handle_key") throw new HandleTakenError(undefined, { cause: err });
    throw err;
  }
}

/** The host also limits a group's name in bytes, which an emoji can have 25 of. */
const GROUP_NAME_MAX_BYTES = 640;

/** Names could once be longer than a group's, which holds 64 graphemes. The household keeps its own. */
function groupName(name: string): string {
  const fits = (text: string) => Buffer.byteLength(text) <= GROUP_NAME_MAX_BYTES;
  const graphemes = Array.from(new Intl.Segmenter().segment(name), ({ segment }) => segment);
  if (graphemes.length <= HOUSEHOLD_NAME_MAX && fits(name)) return name;
  const kept = graphemes.slice(0, HOUSEHOLD_NAME_MAX - 1);
  while (!fits(`${kept.join("")}…`)) kept.pop();
  return `${kept.join("")}…`;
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
  throw new HouseholdAccountError("Another owner started converting this household, and only they can finish it. Ask them to sign in to Buttery again and convert it here.");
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
async function admitMembers(group: GroupRef, print: Print): Promise<{ count: number; waiting: Person[]; failed: Person[] }> {
  const { records } = await callAsHousehold<{ records: { rkey: string }[] }>(group, "com.atproto.space.listRecords", {
    params: { space: membersSpaceRef(group.groupDid), repo: group.groupDid, collection: MEMBERSHIP_NSID, limit: "1000" },
  });
  const inGroup = new Set(records.map((record) => record.rkey));

  let count = 0;
  const waiting: Person[] = [];
  const failed: Person[] = [];
  for (const person of await livePeople(group.householdId)) {
    if (inGroup.has(person.did)) continue;
    try {
      const membership = await admitMember(group, person.did);
      if (!membership) continue;
      count++;
      print(`${person.label} joined the group as ${membership.role}`);
    } catch (err) {
      if (err instanceof AtprotoScopeError) {
        waiting.push(person);
        print(`WAITING: ${person.label} has to sign in to Buttery again before they can join the group; until then they are a member in Buttery only`);
      } else {
        failed.push(person);
        print(`FAILED: ${person.label} could not join the group: ${reason(err)}`);
      }
    }
  }
  return { count, waiting, failed };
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
  for (const owner of owners) if (await hasGranted(owner.did, OWNER_CALLS)) usable.push(owner);
  if (usable.length === 0) {
    print(`would skip: ${owners.length === 0 ? "it has no owner" : noOwnerSession(owners)}`);
    return report("skipped");
  }

  print(`would start a group and its household space through ${usable[0].label}`);
  // Only the host knows what is free, and whether an earlier run already made the group.
  print(
    household.group_handle
      ? `would use the group an earlier run asked for as @${household.group_handle}, if the host has it`
      : `would call it "${suggestHandleLabel(household.name)}" on the group host, or something like it if that is taken`,
  );
  if (groupName(household.name) !== household.name) print(`would name the group "${groupName(household.name)}"; the household keeps its longer name`);
  const waiting: string[] = [];
  for (const person of people) {
    if (person.did === usable[0].did) continue;
    if (await hasGranted(person.did, MEMBER_CALLS)) {
      print(`would join ${person.label} as ${person.role}`);
    } else {
      waiting.push(person.did);
      print(`would leave ${person.label} out of the group until they sign in to Buttery again`);
    }
  }
  print(`would write ${describe(left)}`);
  return report("finished", waiting);
}

// --- shared reads ---------------------------------------------------------

const asRole = (role: string): Role => (role === "owner" ? "owner" : "member");

const readHousehold = (id: string): Promise<Household> => getDb().selectFrom("household").select(["id", "name", "group_handle"]).where("id", "=", id).executeTakeFirstOrThrow();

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
