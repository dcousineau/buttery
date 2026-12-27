import { createServerFn } from "@tanstack/react-start";
import { redirect } from "@tanstack/react-router";
import type { Role } from "./errors";
import type { HouseholdActionResult, HouseholdSummary } from "#/lib/api/types";
import { parseHandleLabel } from "#/lib/household-handle";
import { HOUSEHOLD_NAME_MAX } from "#/lib/household-name";

/**
 * Household lifecycle server functions (§7, §9). Every function is server-only:
 * heavy server deps (`getDb`, kysely `sql`, the authz/session helpers) are
 * pulled in via dynamic `import()` inside each handler so this module stays safe
 * to reference from the client bundle — the same pattern `server/recipes.ts`
 * uses. The client-safe `Role` type and `createServerFn` stub are the only
 * static imports.
 *
 * FROZEN §9 contract — export names, input shapes, and RETURN shapes are what
 * Agent C wires the UI to. Do not change them.
 */

/**
 * The wire DTOs this module returns are declared in the port's `types.ts` and
 * imported from there (offline plan §4.3 / §7): the client caches these shapes
 * in IndexedDB, versions them, and must be able to name them without importing
 * a server module — so it owns the declaration. Re-exported here for the
 * server-side callers that already reach for them through this module.
 */
export type { HouseholdSummary };

/** Coerce a free-text DB role to the ranked `Role` union (unknown → member). */
function asRole(role: string): Role {
  return role === "owner" ? "owner" : "member";
}

/** Validate + normalize a household name (shared by create/rename). */
function validateName(name: unknown): string {
  if (typeof name !== "string") throw new Error("Household name is required.");
  const trimmed = name.trim();
  if (trimmed.length === 0) throw new Error("Household name is required.");
  if (trimmed.length > HOUSEHOLD_NAME_MAX) throw new Error(`Household name must be at most ${HOUSEHOLD_NAME_MAX} characters.`);
  return trimmed;
}

/**
 * Create a household and make the caller its first `owner`, then set it as the
 * caller's active household. The household is a group on the group host, under the
 * handle the caller picked, so this can be refused; nothing is left behind when it
 * is (`lifecycle.ts`). Any authed user may call this; whether to warn "you're
 * already in a household" is a UI concern — the server just creates. `first` is for
 * a form shown only to people in no household, which may be out of date.
 */
export const createHousehold = createServerFn({ method: "POST" })
  .validator((data: { name: string; handle: string; first?: boolean }) => ({
    name: validateName(data?.name),
    handle: parseHandleLabel(data?.handle),
    first: data?.first === true,
  }))
  .handler(async ({ data }): Promise<HouseholdActionResult<{ id: string; name: string; role: "owner" }>> => {
    const { getServerSession } = await import("./session");
    const { resolveRefusals } = await import("./group");
    const { createHouseholdWithGroup } = await import("./lifecycle");

    const session = await getServerSession();
    const did = session?.user.did;
    if (!did) throw redirect({ to: "/login" });
    return resolveRefusals(() => createHouseholdWithGroup({ did, sessionId: session.session.id, ...data }));
  });

/** Rename a household and its group (owners only), bumping `updated_at`. */
export const renameHousehold = createServerFn({ method: "POST" })
  .validator((data: { householdId: string; name: string }) => {
    if (typeof data?.householdId !== "string" || data.householdId.length === 0) throw new Error("householdId is required.");
    return { householdId: data.householdId, name: validateName(data.name) };
  })
  .handler(async ({ data }): Promise<HouseholdActionResult<{ id: string; name: string }>> => {
    const { requireSessionDid } = await import("./session");
    const { resolveRefusals } = await import("./group");
    const { renameHouseholdAs } = await import("./lifecycle");

    const did = await requireSessionDid();
    return resolveRefusals(() => renameHouseholdAs(did, data.householdId, data.name));
  });

/**
 * The caller's LIVE memberships with household summaries + live member counts.
 * → `Array<{ id, name, role, memberCount }>`
 */
export const listMyHouseholds = createServerFn({ method: "GET" }).handler(async (): Promise<HouseholdSummary[]> => {
  const { requireSessionDid } = await import("./session");
  const { getDb } = await import("#/lib/db");

  const did = await requireSessionDid();
  const db = getDb();

  const mine = await db
    .selectFrom("household_member as hm")
    .innerJoin("household as h", "h.id", "hm.household_id")
    .where("hm.did", "=", did)
    .where("hm.deleted_at", "is", null)
    .where("hm.tombstoned", "=", false)
    .where("h.deleted_at", "is", null)
    .select(["h.id as id", "h.name as name", "hm.role as role"])
    .execute();

  if (mine.length === 0) return [];

  const counts = await db
    .selectFrom("household_member")
    .where(
      "household_id",
      "in",
      mine.map((m) => m.id),
    )
    .where("deleted_at", "is", null)
    .where("tombstoned", "=", false)
    .groupBy("household_id")
    .select((eb) => ["household_id", eb.fn.countAll<string>().as("cnt")])
    .execute();

  const countByHousehold = new Map(counts.map((c) => [c.household_id, Number(c.cnt)]));

  return mine.map((m) => ({
    id: m.id,
    name: m.name,
    role: asRole(m.role),
    memberCount: countByHousehold.get(m.id) ?? 0,
  }));
});

/**
 * Soft-delete a household (owners only): mark the household deleted, soft-delete
 * every live membership, and revoke every pending invite — all in one tx.
 * Members with this household active get `active_household_id` cleared on their
 * next request by the §5 stale-active guard (Agent C).
 * → `{ id, deleted: true }`
 */
export const deleteHousehold = createServerFn({ method: "POST" })
  .validator((data: { householdId: string }) => {
    if (typeof data?.householdId !== "string" || data.householdId.length === 0) throw new Error("householdId is required.");
    return { householdId: data.householdId };
  })
  .handler(async ({ data }): Promise<{ id: string; deleted: true }> => {
    const { requireSessionDid } = await import("./session");
    const { deleteHouseholdAs } = await import("./lifecycle");

    return deleteHouseholdAs(await requireSessionDid(), data.householdId);
  });
