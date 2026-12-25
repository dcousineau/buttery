import { createServerFn, createServerOnlyFn } from "@tanstack/react-start";
import { redirect } from "@tanstack/react-router";
import type { HouseholdActionResult } from "#/lib/api/types";
import type { Role } from "./errors";

/**
 * Membership-management server functions (§7, §9): remove / setRole / leave, plus
 * the tombstone path (§7.2). Server-only — heavy deps are dynamically imported
 * per handler (see `households.ts`). The bodies, and the owner invariant (§7.1),
 * are in `membership.ts`.
 *
 * FROZEN §9 contract — names, inputs, RETURN shapes are Agent C's UI surface.
 */

function validateHouseholdId(id: unknown): string {
  if (typeof id !== "string" || id.length === 0) throw new Error("householdId is required.");
  return id;
}

function validateDid(did: unknown): string {
  if (typeof did !== "string" || !did.startsWith("did:")) throw new Error("A valid DID is required.");
  return did;
}

/**
 * Remove a member (owners only): out of the household's group, then soft-delete
 * their membership. Blocked by the owner invariant if the target is the last live
 * owner. Removing yourself is "leave" — prefer `leaveHousehold`, but this handles
 * it too.
 */
export const removeMember = createServerFn({ method: "POST" })
  .validator((data: { householdId: string; did: string }) => ({ householdId: validateHouseholdId(data?.householdId), did: validateDid(data?.did) }))
  .handler(async ({ data }): Promise<HouseholdActionResult<{ householdId: string; did: string; removed: true }>> => {
    const { requireSessionDid } = await import("./session");
    const { resolveRefusals } = await import("./group");
    const { removeMemberAs } = await import("./membership");

    const callerDid = await requireSessionDid();
    return resolveRefusals(() => removeMemberAs(callerDid, data.householdId, data.did));
  });

/**
 * Promote/demote a member (owners only). Promotion to `owner` is always allowed;
 * demotion of an `owner` to `member` is blocked by the owner invariant unless
 * another live owner remains.
 */
export const setMemberRole = createServerFn({ method: "POST" })
  .validator((data: { householdId: string; did: string; role: Role }) => {
    if (data?.role !== "owner" && data?.role !== "member") throw new Error("role must be 'owner' or 'member'.");
    return { householdId: validateHouseholdId(data?.householdId), did: validateDid(data?.did), role: data.role };
  })
  .handler(async ({ data }): Promise<HouseholdActionResult<{ householdId: string; did: string; role: Role }>> => {
    const { requireSessionDid } = await import("./session");
    const { resolveRefusals } = await import("./group");
    const { setMemberRoleAs } = await import("./membership");

    const callerDid = await requireSessionDid();
    return resolveRefusals(() => setMemberRoleAs(callerDid, data.householdId, data.did, data.role));
  });

/**
 * Leave a household (self): its group, then the caller's own membership. If this
 * was their active household, clears `active_household_id`. Blocked if the caller
 * is the last live owner (`LastOwnerError`).
 */
export const leaveHousehold = createServerFn({ method: "POST" })
  .validator((data: { householdId: string }) => ({ householdId: validateHouseholdId(data?.householdId) }))
  .handler(async ({ data }): Promise<HouseholdActionResult<{ householdId: string; left: true }>> => {
    const { getServerSession } = await import("./session");
    const { resolveRefusals } = await import("./group");
    const { leaveHouseholdAs } = await import("./membership");

    const session = await getServerSession();
    const did = session?.user.did;
    if (!did) throw redirect({ to: "/login" });
    const caller = { did, sessionId: session.session.id, activeHouseholdId: session.session.active_household_id ?? null };
    return resolveRefusals(() => leaveHouseholdAs(caller, data.householdId));
  });

/**
 * Account-deletion tombstone path (§7.2). NOT a server function — a plain helper
 * meant to be invoked by an account-lifecycle event handler. Soft-deletes +
 * tombstones the membership (retaining the row, attributed to the dead DID, for
 * audit). If the dead account was the SOLE live owner of a live household, the
 * household is soft-deleted (its chosen resolution: no live owner can exist, so
 * it can no longer be administered).
 *
 * TODO(lifecycle): DETECTION IS A DOCUMENTED HOLE — no account-deletion event
 * feed calls this yet (§12). Wire an atproto account-deletion / tombstone signal
 * to this function when that feed exists.
 */
export const tombstoneMemberForDeletedAccount = createServerOnlyFn(async (householdId: string, did: string): Promise<void> => {
  const { getDb } = await import("#/lib/db");
  const { sql } = await import("kysely");
  const { liveOwnerDids } = await import("./membership");

  await getDb()
    .transaction()
    .execute(async (trx) => {
      await trx
        .updateTable("household_member")
        .set({ deleted_at: sql`now()`, tombstoned: true })
        .where("household_id", "=", householdId)
        .where("did", "=", did)
        .execute();

      // Sole-owner death → the household is left with no live owner; soft-delete
      // it (mirror `deleteHousehold`'s cascade) so nothing renders against a
      // household that can never be administered again.
      const owners = await liveOwnerDids(trx, householdId);
      if (owners.length === 0) {
        const household = await trx.selectFrom("household").select(["deleted_at"]).where("id", "=", householdId).executeTakeFirst();
        if (household && household.deleted_at === null) {
          await trx
            .updateTable("household")
            .set({ deleted_at: sql`now()` })
            .where("id", "=", householdId)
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
        }
      }
    });
});
