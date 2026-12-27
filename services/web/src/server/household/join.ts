import type { Kysely } from "kysely";
import { sql } from "kysely";
import type { DB } from "#/db/types";
import { getDb } from "#/lib/db";
import { callHostAsPerson } from "#/lib/atproto/group-host";
import type { PersonHostMethod } from "#/lib/atproto/scopes";
import { type Membership, loadLiveMembership } from "../authz";
import { importMemberRecipes } from "./autoimport";
import { flushHousehold } from "./box-sync";
import { InvalidInvite, InviteHouseholdGone, InviteNotForYou, type Role } from "./errors";
import { type GroupRef, deleteGroupMembership, loadHouseholdGroup, putGroupMembership, requireActive, withHouseholdGroup } from "./group";
import { type Invite, assessInviteForAcceptance } from "./invite-assess";
import { setActiveHousehold } from "./session";

/**
 * Joining a household by invite. Session-free body of `acceptInvite` (by token)
 * and `acceptBoundInviteById` (by id, for an invite bound to the caller).
 *
 * The group host admits only someone who asked, so joining is: the invitee asks,
 * Buttery writes their membership as the group, then the rows. Buttery's invite is
 * the gate: a request from someone without one stays pending on the host. A use is
 * spent only by the last step, so any failure leaves the invite redeemable, and
 * every step can be repeated.
 */
export type InviteKey = { tokenHash: string } | { boundInviteId: string };

export async function joinByInvite(caller: { did: string; sessionId: string }, key: InviteKey): Promise<{ householdId: string; name: string }> {
  const { invite, alreadyIn } = await checkInvite(getDb(), key, caller.did);
  if (!alreadyIn) {
    await withHouseholdGroup(invite.household_id, async (group) => {
      requireActive(group);
      await callHostAsPerson(caller.did, "org.atgrp.requestJoin", { group: group.groupDid });
      await putGroupMembership(group, caller.did, invite.role === "owner" ? "owner" : "member", new Date());
    });
  }

  try {
    const joined = await getDb()
      .transaction()
      .execute((trx) => commitJoin(trx, caller, key));
    void flushHousehold(joined.householdId);
    return joined;
  } catch (err) {
    if (!alreadyIn) await undoAdmission(invite.household_id, caller.did);
    throw err;
  }
}

/** The invite, if this person may use it now. `alreadyIn` when they need not. */
async function checkInvite(db: Kysely<DB>, key: InviteKey, did: string, lock = false): Promise<{ invite: Invite; household: { id: string; name: string }; alreadyIn: boolean }> {
  let query = db.selectFrom("household_invite").selectAll();
  query = "tokenHash" in key ? query.where("token_hash", "=", key.tokenHash) : query.where("id", "=", key.boundInviteId);
  // Locked so a concurrent accept can't over-consume `uses`.
  const invite = await (lock ? query.forUpdate() : query).executeTakeFirst();
  if (!invite) throw new InvalidInvite();
  // An id is not a secret, so it opens only an invite bound to the caller.
  if ("boundInviteId" in key && invite.bound_to_did !== did) throw new InviteNotForYou();

  const household = await db.selectFrom("household").select(["id", "name", "deleted_at"]).where("id", "=", invite.household_id).executeTakeFirst();
  const alreadyIn = (await loadLiveMembership(did, invite.household_id, db)) !== undefined;
  // Before the invite's own state: someone retrying after their join succeeded
  // may be holding an invite that join used up.
  if (!alreadyIn) {
    const problem = assessInviteForAcceptance(invite, did, new Date());
    if (problem) throw problem;
  }
  if (!household || household.deleted_at !== null) throw new InviteHouseholdGone();
  return { invite, household, alreadyIn };
}

async function commitJoin(trx: Kysely<DB>, { did, sessionId }: { did: string; sessionId: string }, key: InviteKey): Promise<{ householdId: string; name: string }> {
  const { invite, household, alreadyIn } = await checkInvite(trx, key, did, true);
  if (!alreadyIn) {
    // Revive a soft-deleted row (the key is household + person) on a re-join.
    const membership = { role: invite.role as Role, invited_by_did: invite.created_by_did };
    await trx
      .insertInto("household_member")
      .values({ household_id: household.id, did, ...membership })
      .onConflict((oc) => oc.columns(["household_id", "did"]).doUpdateSet({ ...membership, deleted_at: null, tombstoned: false, joined_at: sql`now()` }))
      .execute();

    // Flip to `accepted` once used up: at once for a bound invite, on the last
    // use for a shared link.
    const uses = invite.uses + 1;
    await trx
      .updateTable("household_invite")
      .set({ uses, status: uses >= invite.max_uses ? "accepted" : invite.status })
      .where("id", "=", invite.id)
      .execute();

    // New member's public recipes become household recipes automatically when
    // their Autoimport My Recipes preference is on (default).
    await importMemberRecipes(trx, household.id, did);
    // TODO(email): notify the inviting owner (`invite.created_by_did`) that the
    // invite was accepted (§6.3 / §11).
  }
  await setActiveHousehold(sessionId, household.id, trx);
  return { householdId: household.id, name: household.name };
}

/**
 * Make sure nobody is in the group without a live membership here. The host may
 * have admitted someone Buttery then turned away, for example because the invite's
 * last use went to somebody else in between; or {@link joinIfWaiting} may have
 * joined them while they were being removed. Best effort.
 */
export async function undoAdmission(householdId: string, did: string): Promise<void> {
  try {
    if (await loadLiveMembership(did, householdId)) return;
    const group = await loadHouseholdGroup(householdId);
    if (group?.state === "active") await deleteGroupMembership(group, did);
  } catch (err) {
    console.error(`[household] ${did} is in the group of household ${householdId} without a membership here:`, err);
  }
}

// --- joining the group of a converted household ---------------------------

/** Whether someone's stored session was granted these calls. Only making one tells if it still works. */
export async function hasGranted(did: string, methods: readonly PersonHostMethod[]): Promise<boolean> {
  const row = await getDb().selectFrom("atproto_oauth_session").select("value").where("key", "=", did).executeTakeFirst();
  if (!row) return false;
  const { tokenSet } = JSON.parse(row.value) as { tokenSet?: { scope?: string } };
  const granted = new Set(tokenSet?.scope?.split(" "));
  return methods.every((method) => granted.has(`rpc:${method}?aud=*`));
}

/**
 * Put someone who is a member here in the household's group too: they ask, and
 * Buttery admits them in the role they have now. Null, admitting nobody, when they
 * are no longer a member.
 */
export async function admitMember(group: GroupRef, did: string): Promise<Membership | null> {
  const { status } = await callHostAsPerson<{ status: string }>(did, "org.atgrp.requestJoin", { group: group.groupDid });
  const membership = await loadLiveMembership(did, group.householdId);
  if (!membership) return null;
  if (status !== "admitted") {
    await putGroupMembership(group, did, membership.role === "owner" ? "owner" : "member", membership.joined_at);
    await undoAdmission(group.householdId, did);
  }
  return membership;
}

const RETRY_MS = 60_000;
/** `<did> <household>` of people known to be in the group, and when to try the others again. */
const inGroup = new Set<string>();
const retryAt = new Map<string, number>();

/**
 * Join a member who was left out when their household was converted, because their
 * session could not ask then. Run whenever they open the household, so it asks the
 * host once per person and process, and nobody whose session still cannot. Never
 * throws: they can use the household in Buttery meanwhile.
 */
export async function joinIfWaiting(did: string, householdId: string): Promise<void> {
  const key = `${did} ${householdId}`;
  if (inGroup.has(key) || (retryAt.get(key) ?? 0) > Date.now()) return;
  try {
    const group = await loadHouseholdGroup(householdId);
    if (group?.state !== "active" || !(await hasGranted(did, ["org.atgrp.requestJoin"]))) return;
    retryAt.set(key, Date.now() + RETRY_MS);
    if (await admitMember(group, did)) inGroup.add(key);
    retryAt.delete(key);
  } catch (err) {
    console.error(`[household] ${did} could not join the group of household ${householdId}:`, err);
  }
}
