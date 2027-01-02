import type { Kysely } from "kysely";
import { sql } from "kysely";
import type { DB } from "#/db/types";
import { getDb } from "#/lib/db";
import { callHostAsPerson } from "#/lib/atproto/group-host";
import { GroupHostError } from "#/lib/atproto/group-host-errors";
import { AtprotoScopeError } from "#/lib/atproto/recipe-writes";
import { type Membership, assertMember, loadLiveMembership } from "../authz";
import { LastOwnerError, NotAMemberError, type Role } from "./errors";
import { type GroupRef, deleteGroupMembership, forgetGroupSession, markNeedsReauth, putGroupMembership, reauthorizeGroup, requireActive, withHouseholdGroup } from "./group";
import { undoAdmission } from "./join";
import { wouldDropLastOwner } from "./owner-invariant";
import { setActiveHousehold } from "./session";

/**
 * Leaving, removing and changing roles. Session-free bodies of the server
 * functions in `members.ts`.
 *
 * Each one checks the caller and the owner invariant, changes the group, then
 * changes Postgres. The group goes first because it can refuse; every host call
 * here can be repeated, so a failure in between is fixed by trying again.
 */

/** Live-owner DIDs for a household, read inside a transaction for the invariant. */
export async function liveOwnerDids(trx: Kysely<DB>, householdId: string): Promise<string[]> {
  const rows = await trx
    .selectFrom("household_member")
    .select(["did"])
    .where("household_id", "=", householdId)
    .where("role", "=", "owner")
    .where("deleted_at", "is", null)
    .where("tombstoned", "=", false)
    // Lock the live-owner rows so two concurrent owner exits/demotions serialize
    // on the shared owner set — otherwise both read `owners=[A,B]`, both pass
    // `wouldDropLastOwner`, and both commit, leaving a household with 0 owners.
    .forUpdate()
    .execute();
  return rows.map((r) => r.did);
}

async function assertOwnerRemains(db: Kysely<DB>, membership: Membership, message?: string): Promise<void> {
  if (membership.role !== "owner") return;
  if (wouldDropLastOwner(await liveOwnerDids(db, membership.household_id), membership.did)) throw new LastOwnerError(message);
}

async function loadTarget(did: string, householdId: string, db?: Kysely<DB>): Promise<Membership> {
  const target = await loadLiveMembership(did, householdId, db);
  if (!target) throw new NotAMemberError("That person is not a member of this household.");
  return target;
}

/**
 * The group, ready for `actorDid` to end `targetDid`'s owner role. When that owner
 * is the one who authorised Buttery, the change would cut off the session making
 * it, so the acting owner takes over the authorisation first.
 */
async function groupForEnding(group: GroupRef, actorDid: string, targetDid: string): Promise<GroupRef> {
  return group.authorizedByDid === targetDid && actorDid !== targetDid ? reauthorizeGroup(group, actorDid) : requireActive(group);
}

/**
 * Take someone out of the group as themselves. True when the group's session went
 * with them: forget it once Postgres agrees they have left.
 */
async function leaveGroup(group: GroupRef, did: string): Promise<boolean> {
  try {
    await callHostAsPerson(did, "org.atgrp.leaveGroup", { group: group.groupDid });
  } catch (err) {
    // An earlier try got this far, or they never joined.
    if (err instanceof GroupHostError && err.error === "NotAMember") return group.authorizedByDid === did;
    // A session too old to leave is one that could not have joined either, or did
    // before the group took their grant. `undoAdmission` takes them out as the group.
    if (err instanceof AtprotoScopeError) return false;
    throw err;
  }
  // Leaving ended every grant this person gave, so the stored session is dead.
  return group.authorizedByDid === did;
}

async function endMembership(trx: Kysely<DB>, householdId: string, did: string): Promise<void> {
  await trx
    .updateTable("household_member")
    .set({ deleted_at: sql`now()` })
    .where("household_id", "=", householdId)
    .where("did", "=", did)
    .where("deleted_at", "is", null)
    .where("tombstoned", "=", false)
    .execute();
  await markNeedsReauth(householdId, did, trx);
}

/** Leave a household. Also drops it as the active household of this session. */
export async function leaveHouseholdAs(
  { did, sessionId, activeHouseholdId }: { did: string; sessionId: string; activeHouseholdId: string | null },
  householdId: string,
): Promise<{ householdId: string; left: true }> {
  const membership = await assertMember(did, householdId);
  await assertOwnerRemains(getDb(), membership);

  let sessionGone: string | null = null;
  await withHouseholdGroup(householdId, async (group) => {
    if (await leaveGroup(group, did)) sessionGone = group.groupDid;
  });

  await getDb()
    .transaction()
    .execute(async (trx) => {
      await assertOwnerRemains(trx, await loadTarget(did, householdId, trx));
      await endMembership(trx, householdId, did);
      if (activeHouseholdId === householdId) await setActiveHousehold(sessionId, null, trx);
    });
  if (sessionGone) await forgetGroupSession(sessionGone);
  await undoAdmission(householdId, did);
  return { householdId, left: true };
}

/** Remove a member (owners only). */
export async function removeMemberAs(actorDid: string, householdId: string, targetDid: string): Promise<{ householdId: string; did: string; removed: true }> {
  const message = "Cannot remove the last owner. Promote another owner or delete the household first.";
  await assertMember(actorDid, householdId, "owner");
  await assertOwnerRemains(getDb(), await loadTarget(targetDid, householdId), message);

  let sessionGone: string | null = null;
  await withHouseholdGroup(householdId, async (group) => {
    if (actorDid !== targetDid) return deleteGroupMembership(await groupForEnding(group, actorDid, targetDid), targetDid);
    if (await leaveGroup(group, targetDid)) sessionGone = group.groupDid;
  });

  await getDb()
    .transaction()
    .execute(async (trx) => {
      await assertMember(actorDid, householdId, "owner", (d, h) => loadLiveMembership(d, h, trx));
      await assertOwnerRemains(trx, await loadTarget(targetDid, householdId, trx), message);
      await endMembership(trx, householdId, targetDid);
    });

  if (sessionGone) await forgetGroupSession(sessionGone);
  await undoAdmission(householdId, targetDid);

  // TODO(email): notify the removed member (§11).
  return { householdId, did: targetDid, removed: true };
}

/** Promote or demote a member (owners only). */
export async function setMemberRoleAs(actorDid: string, householdId: string, targetDid: string, role: Role): Promise<{ householdId: string; did: string; role: Role }> {
  const message = "Cannot demote the last owner. Promote another owner first.";
  await assertMember(actorDid, householdId, "owner");
  const target = await loadTarget(targetDid, householdId);
  if (role === "member") await assertOwnerRemains(getDb(), target, message);

  await withHouseholdGroup(householdId, async (group) => {
    const acting = role === "member" ? await groupForEnding(group, actorDid, targetDid) : requireActive(group);
    try {
      await putGroupMembership(acting, targetDid, role, target.joined_at);
    } catch (err) {
      // They are not in the group yet, so there is no membership to change. Joining
      // later admits them in the role this sets.
      if (!(err instanceof GroupHostError && err.error === "JoinRequestNotFound")) throw err;
    }
  });

  await getDb()
    .transaction()
    .execute(async (trx) => {
      await assertMember(actorDid, householdId, "owner", (d, h) => loadLiveMembership(d, h, trx));
      const current = await loadTarget(targetDid, householdId, trx);
      if (role === "member") {
        await assertOwnerRemains(trx, current, message);
        await markNeedsReauth(householdId, targetDid, trx);
      }
      await trx
        .updateTable("household_member")
        .set({ role })
        .where("household_id", "=", householdId)
        .where("did", "=", targetDid)
        .where("deleted_at", "is", null)
        .where("tombstoned", "=", false)
        .execute();
    });

  // TODO(email): notify the member when promoted to owner (§11).
  return { householdId, did: targetDid, role };
}
