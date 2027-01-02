import { type Kysely, sql } from "kysely";
import type { DB } from "#/db/types";
import { getDb } from "#/lib/db";
import { assertPersonMayCall, authorizeGroupSession, callHostAsPerson, describeGroupHost } from "#/lib/atproto/group-host";
import { GroupHostError } from "#/lib/atproto/group-host-errors";
import { AtprotoScopeError } from "#/lib/atproto/recipe-writes";
import { assertMember } from "../authz";
import { importMemberRecipes } from "./autoimport";
import { flushHousehold } from "./box-sync";
import { AlreadyInHouseholdError, HandleTakenError, HouseholdAccountError } from "./errors";
import {
  type GroupRef,
  callAsHousehold,
  createHouseholdSpace,
  forgetGroupSession,
  loadHouseholdGroup,
  recordHouseholdGroup,
  requireActive,
  startGroup,
  withHouseholdGroup,
} from "./group";
import { ABOUT_NSID, metaSpaceRef } from "./group-mapping";
import { isHandleFree } from "./handle";
import { ulid } from "./ids";
import { setActiveHousehold } from "./session";

/**
 * Creating, renaming and deleting a household: its group first, then Postgres.
 * Session-free bodies of the server functions in `households.ts`.
 */

interface Founder {
  did: string;
  sessionId: string;
  name: string;
  handle: string;
  /** Refuse if they are in a household already. */
  first?: boolean;
}

/**
 * Create a household: its group, Buttery's sign-in as that group, the household
 * space, then the rows. All or nothing — a failure anywhere deletes the group.
 * `handle` is the label they picked, as `parseHandleLabel` gives it.
 */
export async function createHouseholdWithGroup(founder: Founder): Promise<{ id: string; name: string; role: "owner" }> {
  const id = ulid();
  try {
    await setUpHousehold(id, founder);
  } catch (err) {
    if (err instanceof AtprotoScopeError || err instanceof HandleTakenError || err instanceof AlreadyInHouseholdError) throw err;
    const reason = err instanceof GroupHostError ? err.message : "Something went wrong while setting up its account.";
    throw new HouseholdAccountError(`Your household wasn’t created. ${reason}`, { cause: err });
  }
  void flushHousehold(id);
  return { id, name: founder.name, role: "owner" };
}

async function assertInNoHousehold(db: Kysely<DB>, did: string): Promise<void> {
  const membership = await db
    .selectFrom("household_member as m")
    .innerJoin("household as h", "h.id", "m.household_id")
    .where("m.did", "=", did)
    .where("m.deleted_at", "is", null)
    .where("m.tombstoned", "=", false)
    .where("h.deleted_at", "is", null)
    .select("h.id")
    .executeTakeFirst();
  if (membership) throw new AlreadyInHouseholdError();
}

async function setUpHousehold(id: string, { did, sessionId, name, handle: label, first }: Founder): Promise<void> {
  if (first) await assertInNoHousehold(getDb(), did);
  // Every permission this needs, clean-up included, before the group exists.
  await assertPersonMayCall(did, ["org.atgrp.internal.createGroup", "org.atgrp.internal.approveAuthorization", "org.atgrp.internal.deleteGroup"]);
  const handle = `${label}${(await describeGroupHost()).handleDomain}`;
  if (!(await isHandleFree(handle))) throw new HandleTakenError();
  const groupDid = await startGroup(handle, did, name);

  try {
    await authorizeGroupSession(groupDid, did);
    await createHouseholdSpace(groupDid);
    await getDb()
      .transaction()
      .execute(async (trx) => {
        if (first) {
          // Locked so that two tabs submitting at once can't both find no household.
          await trx.selectFrom("user").select("id").where("did", "=", did).forUpdate().execute();
          await assertInNoHousehold(trx, did);
        }
        await trx.insertInto("household").values({ id, name, created_by_did: did, group_handle: handle }).execute();
        await trx.insertInto("household_member").values({ household_id: id, did, role: "owner", invited_by_did: null }).execute();
        await recordHouseholdGroup(trx, id, groupDid, did);
        // Put the creator straight into their new household's context.
        await setActiveHousehold(sessionId, id, trx);
        // A founder's public recipes become household recipes automatically when
        // their Autoimport My Recipes preference is on (default).
        await importMemberRecipes(trx, id, did);
      });
  } catch (err) {
    await discardGroup(groupDid, did);
    throw err;
  }
}

/** Best effort: a group left behind is unreachable from Buttery, so say which. */
async function discardGroup(groupDid: string, founderDid: string): Promise<void> {
  await forgetGroupSession(groupDid);
  try {
    await callHostAsPerson(founderDid, "org.atgrp.internal.deleteGroup", { group: groupDid });
  } catch (err) {
    console.error(`[household] could not delete the unused group ${groupDid}:`, err);
  }
}

/** Rename a household (owners only): the group's display name, then the index. */
export async function renameHouseholdAs(did: string, householdId: string, name: string): Promise<{ id: string; name: string }> {
  await assertMember(did, householdId, "owner");
  await withHouseholdGroup(householdId, (group) => putGroupName(requireActive(group), name));
  await getDb()
    .updateTable("household")
    .set({ name, updated_at: sql`now()` })
    .where("id", "=", householdId)
    .where("deleted_at", "is", null)
    .execute();
  return { id: householdId, name };
}

/** The record is replaced whole, so carry over what another app may have set. */
async function putGroupName(group: GroupRef, displayName: string): Promise<void> {
  const record = { repo: group.groupDid, space: metaSpaceRef(group.groupDid), collection: ABOUT_NSID, rkey: "self" };
  const { value } = await callAsHousehold<{ value: Record<string, unknown> }>(group, "com.atproto.space.getRecord", { params: record });
  await callAsHousehold(group, "com.atproto.space.putRecord", { input: { ...record, record: { ...value, displayName } } });
}

/**
 * Soft-delete a household (owners only): the household, every live membership and
 * every pending invite, in one transaction. Its group stays on the host with its
 * records, but Buttery signs out of it.
 */
export async function deleteHouseholdAs(did: string, householdId: string): Promise<{ id: string; deleted: true }> {
  await assertMember(did, householdId, "owner");
  const group = await loadHouseholdGroup(householdId);

  await getDb()
    .transaction()
    .execute(async (trx) => {
      await trx
        .updateTable("household")
        .set({ deleted_at: sql`now()` })
        .where("id", "=", householdId)
        .where("deleted_at", "is", null)
        .execute();
      await trx
        .updateTable("household_member")
        .set({ deleted_at: sql`now()` })
        .where("household_id", "=", householdId)
        .where("deleted_at", "is", null)
        .execute();
      await trx
        .updateTable("household_invite")
        .set({ status: "revoked", revoked_at: sql`now()` })
        .where("household_id", "=", householdId)
        .where("status", "=", "pending")
        .execute();
      await trx.updateTable("household_group").set({ state: "needs_reauth" }).where("household_id", "=", householdId).execute();
    });
  if (group) await forgetGroupSession(group.groupDid);

  // TODO(email): notify remaining members that the household was deleted (§11).
  return { id: householdId, deleted: true };
}
