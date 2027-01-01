import { HOUSEHOLD_SPACE_NSID, householdSpaceRef } from "@buttery/lexicons/household";
import type { Kysely } from "kysely";
import type { DB } from "#/db/types";
import { getDb } from "#/lib/db";
import {
  type GroupCall,
  authorizeGroupSession,
  callAsGroup,
  callHostAsPerson,
  describeGroupHost,
  fetchAsGroup,
  findGroupByHandle,
  groupHostUrl,
  revokeGroupSession,
} from "#/lib/atproto/group-host";
import { GroupForbiddenError, GroupHostError, GroupSessionLostError, LastAdminError } from "#/lib/atproto/group-host-errors";
import { AtprotoScopeError } from "#/lib/atproto/recipe-writes";
import type { HouseholdAccountView, HouseholdActionResult } from "#/lib/api/types";
import { assertMember } from "../authz";
import { HandleTakenError, HouseholdAccountError, HouseholdNeedsReauthError, LastOwnerError } from "./errors";
import { HOUSEHOLD_SPACE_POLICY, MEMBERSHIP_NSID, idHandle, membersSpaceRef, membershipRecord } from "./group-mapping";
import type { Role } from "./errors";

/**
 * A household's Atmosphere Group, as the rest of the server sees it: which group
 * it is, whether Buttery can still act as it, and the calls that act.
 *
 * AUTHORIZATION IS THE CALLER'S. Buttery holds one session per group, so nothing
 * here knows which member is asking: run `assertMember` first.
 */

export interface GroupRef {
  householdId: string;
  groupDid: string;
  /** The household space: `at:space/<group did>/recipes.buttery.household/self`. */
  spaceRef: string;
  state: "active" | "needs_reauth";
  /** The owner whose grant the group session runs on. */
  authorizedByDid: string;
}

/** The household's group, or null for a household created before groups existed. */
export async function loadHouseholdGroup(householdId: string, db: Kysely<DB> = getDb()): Promise<GroupRef | null> {
  const row = await db.selectFrom("household_group").selectAll().where("household_id", "=", householdId).executeTakeFirst();
  if (!row) return null;
  return {
    householdId,
    groupDid: row.group_did,
    spaceRef: householdSpaceRef(row.group_did),
    state: row.state === "active" ? "active" : "needs_reauth",
    authorizedByDid: row.authorized_by_did,
  };
}

/** Start a group on the host with this handle, and `founderDid` as its first admin. */
export async function startGroup(handle: string, founderDid: string, displayName: string): Promise<string> {
  try {
    const { did } = await callHostAsPerson<{ did: string }>(founderDid, "org.atgrp.internal.createGroup", {
      handle,
      displayName,
      joinPolicy: "approval",
      metaPublicRead: false,
    });
    return did;
  } catch (err) {
    if (err instanceof GroupHostError && err.error === "HandleTaken") throw new HandleTakenError(undefined, { cause: err });
    throw err;
  }
}

/**
 * A group that was made for this household but never recorded as its own, because
 * the run that made it stopped. It has the handle that run wrote down first, or the
 * one every group had before handles could be picked.
 */
export async function findUnfinishedGroup(household: { id: string; group_handle: string | null }): Promise<{ groupDid: string; handle: string } | null> {
  const { handleDomain } = await describeGroupHost();
  for (const handle of [household.group_handle, idHandle(household.id, handleDomain)]) {
    const groupDid = handle && (await findGroupByHandle(handle));
    if (groupDid) return { groupDid, handle };
  }
  return null;
}

/** Create the household space. Buttery must be signed in as the group. */
export async function createHouseholdSpace(groupDid: string): Promise<void> {
  await callAsGroup(groupDid, "com.atproto.space.createSpace", { input: { spaceType: HOUSEHOLD_SPACE_NSID, skey: "self", policy: HOUSEHOLD_SPACE_POLICY } });
}

/** Record that this group is the household's. From here on its rows owe the space their writes. */
export async function recordHouseholdGroup(trx: Kysely<DB>, householdId: string, groupDid: string, authorizedByDid: string): Promise<void> {
  await trx
    .insertInto("household_group")
    .values({ household_id: householdId, group_did: groupDid, host: groupHostUrl(), state: "active", authorized_by_did: authorizedByDid })
    .execute();
}

/**
 * Do the group's half of a change. This is the one place a household with no
 * group is let through: it has nothing on any host, so Postgres is all of it.
 */
export async function withHouseholdGroup(householdId: string, act: (group: GroupRef) => Promise<unknown>): Promise<void> {
  const group = await loadHouseholdGroup(householdId);
  if (group) await act(group);
}

/** Refuse early when we already know the session cannot do an owner's work. */
export function requireActive(group: GroupRef): GroupRef {
  if (group.state !== "active") throw new HouseholdNeedsReauthError();
  return group;
}

/**
 * Call the host as the household's group. When the session is gone, or its owner's
 * roles no longer allow the call, the household is marked `needs_reauth` and
 * `HouseholdNeedsReauthError` is thrown.
 *
 * Does not look at `state` first: after the authorising owner is demoted, the
 * session still writes recipes but not memberships. Use {@link requireActive} for
 * the latter.
 */
export async function callAsHousehold<T = unknown>(group: GroupRef, nsid: string, call: GroupCall): Promise<T> {
  return noticeLostGrant(group, () => callAsGroup<T>(group.groupDid, nsid, call));
}

/** {@link callAsHousehold} for a request whose body is not JSON (blobs). */
export async function fetchAsHousehold(group: GroupRef, path: `/${string}`, init: RequestInit): Promise<Response> {
  return noticeLostGrant(group, () => fetchAsGroup(group.groupDid, path, init));
}

async function noticeLostGrant<T>(group: GroupRef, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (err) {
    if (err instanceof GroupSessionLostError || err instanceof GroupForbiddenError) {
      await markNeedsReauth(group.householdId, group.authorizedByDid);
      throw new HouseholdNeedsReauthError(undefined, { cause: err });
    }
    throw err;
  }
}

/**
 * Record that the grant `authorizedByDid` gave can no longer do an owner's work.
 * Does nothing when another owner has authorised since. Pass the transaction that
 * ends that owner's role, so the two cannot disagree.
 */
export async function markNeedsReauth(householdId: string, authorizedByDid: string, db: Kysely<DB> = getDb()): Promise<void> {
  await db.updateTable("household_group").set({ state: "needs_reauth" }).where("household_id", "=", householdId).where("authorized_by_did", "=", authorizedByDid).execute();
}

/** Sign Buttery in as the group again, on `ownerDid`'s authority. */
export async function reauthorizeGroup(group: GroupRef, ownerDid: string): Promise<GroupRef> {
  await authorizeGroupSession(group.groupDid, ownerDid);
  await getDb().updateTable("household_group").set({ state: "active", authorized_by_did: ownerDid }).where("household_id", "=", group.householdId).execute();
  return { ...group, state: "active", authorizedByDid: ownerDid };
}

/** End Buttery's sign-in as a group it has no more use for. Never throws. */
export async function forgetGroupSession(groupDid: string): Promise<void> {
  try {
    await revokeGroupSession(groupDid);
  } catch (err) {
    console.error(`[household] could not revoke the session for group ${groupDid}:`, err);
  }
}

/** Reconnect a household's account on the word of one of its owners. */
export async function reconnectAs(did: string, householdId: string): Promise<object> {
  await assertMember(did, householdId, "owner");
  await withHouseholdGroup(householdId, (group) => reauthorizeGroup(group, did));
  return {};
}

/** The account as the settings page shows it. Works while the host is down. */
export async function readHouseholdAccount(householdId: string): Promise<HouseholdAccountView> {
  const group = await loadHouseholdGroup(householdId);
  const household = await getDb().selectFrom("household").select(["id", "group_handle"]).where("id", "=", householdId).executeTakeFirstOrThrow();
  if (!group) return { state: "none", unfinishedHandle: (await findUnfinishedGroup(household).catch(() => null))?.handle ?? null };
  const host = household.group_handle ? null : await describeGroupHost().catch(() => null);
  const connectedBy = await getDb().selectFrom("user").select("handle").where("did", "=", group.authorizedByDid).executeTakeFirst();
  return {
    state: group.state,
    did: group.groupDid,
    handle: household.group_handle ?? (host && idHandle(householdId, host.handleDomain)),
    connectedByHandle: connectedBy?.handle ?? null,
  };
}

/** Give someone a membership with this role, or change the one they have. */
export async function putGroupMembership(group: GroupRef, did: string, role: Role, joinedAt: Date): Promise<void> {
  await callAsHousehold(group, "com.atproto.space.putRecord", {
    input: { space: membersSpaceRef(group.groupDid), repo: group.groupDid, collection: MEMBERSHIP_NSID, rkey: did, record: membershipRecord(role, joinedAt) },
  });
}

/** Take someone out of the group. Succeeds when they are already out. */
export async function deleteGroupMembership(group: GroupRef, did: string): Promise<void> {
  await callAsHousehold(group, "com.atproto.space.deleteRecord", {
    input: { space: membersSpaceRef(group.groupDid), repo: group.groupDid, collection: MEMBERSHIP_NSID, rkey: did },
  });
}

/**
 * Run a household change and turn the refusals a person can act on into results:
 * their own grant is too old, the household's is, or the handle they picked is gone.
 * A client cannot tell thrown errors apart, only read their message, so these must
 * not be thrown at it.
 */
export async function resolveRefusals<T extends object>(change: () => Promise<T>): Promise<HouseholdActionResult<T>> {
  try {
    return { status: "ok", ...(await change()) };
  } catch (err) {
    if (err instanceof AtprotoScopeError) return { status: "reauth_required", missingScope: err.missingScope };
    if (err instanceof HouseholdNeedsReauthError) return { status: "needs_reauth" };
    if (err instanceof HandleTakenError) return { status: "handle_taken" };
    if (err instanceof LastAdminError) throw new LastOwnerError(undefined, { cause: err });
    if (err instanceof GroupHostError) throw new HouseholdAccountError(err.message, { cause: err });
    throw err;
  }
}
