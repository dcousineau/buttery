import { createServerFn } from "@tanstack/react-start";
import * as z from "zod";
import type { ConvertedHousehold, HandleCheck, HouseholdAccountView, HouseholdActionResult } from "#/lib/api/types";
import { parseHandleLabel } from "#/lib/household-handle";

/**
 * The household's account on the group host, for the household settings page.
 * Server-only imports are dynamic, as in `households.ts`.
 */

const householdIdInput = z.object({ householdId: z.string().min(1) });

/** The account's status. Any live member may look. */
export const getHouseholdAccount = createServerFn({ method: "GET" })
  .validator((data: unknown) => householdIdInput.parse(data))
  .handler(async ({ data }): Promise<HouseholdAccountView> => {
    const { requireSessionDid } = await import("./session");
    const { assertMember } = await import("../authz");
    const { readHouseholdAccount } = await import("./group");

    await assertMember(await requireSessionDid(), data.householdId);
    return readHouseholdAccount(data.householdId);
  });

/** Sign Buttery in as the household's group again (owners only). */
export const reconnectHouseholdAccount = createServerFn({ method: "POST" })
  .validator((data: unknown) => householdIdInput.parse(data))
  .handler(async ({ data }): Promise<HouseholdActionResult> => {
    const { requireSessionDid } = await import("./session");
    const { reconnectAs, resolveRefusals } = await import("./group");
    const { flushAfterReconnect } = await import("./box-sync");

    const did = await requireSessionDid();
    const result = await resolveRefusals(() => reconnectAs(did, data.householdId));
    if (result.status === "ok") void flushAfterReconnect(data.householdId);
    return result;
  });

/** The suffix every new handle gets, to show before one is picked. */
export const getHandleDomain = createServerFn({ method: "GET" }).handler(async (): Promise<string> => {
  const { requireSessionDid } = await import("./session");
  const { describeGroupHost } = await import("#/lib/atproto/group-host");

  await requireSessionDid();
  return (await describeGroupHost()).handleDomain;
});

/**
 * Whether a handle is free or, with `orSimilar`, the nearest one that is. Give
 * `householdId` when converting that household: it may have been promised the handle.
 */
export const checkHouseholdHandle = createServerFn({ method: "GET" })
  .validator((data: { handle: string; orSimilar: boolean; householdId?: string }) => ({
    label: parseHandleLabel(data?.handle),
    ...z.object({ orSimilar: z.boolean(), householdId: z.string().min(1).optional() }).parse(data),
  }))
  .handler(async ({ data }): Promise<HandleCheck> => {
    const { requireSessionDid } = await import("./session");
    const { assertMember } = await import("../authz");
    const { checkHandle, findFreeHandle } = await import("./handle");

    const did = await requireSessionDid();
    if (data.householdId) await assertMember(did, data.householdId, "owner");
    return (data.orSimilar ? findFreeHandle : checkHandle)(data.label, data.householdId);
  });

/** Give a household made before groups its account (owners only). */
export const convertHousehold = createServerFn({ method: "POST" })
  .validator((data: { householdId: string; handle: string }) => ({ ...householdIdInput.parse(data), label: parseHandleLabel(data?.handle) }))
  .handler(async ({ data }): Promise<HouseholdActionResult<ConvertedHousehold>> => {
    const { requireSessionDid } = await import("./session");
    const { resolveRefusals } = await import("./group");
    const { convertHouseholdAs } = await import("./migrate");

    const did = await requireSessionDid();
    return resolveRefusals(() => convertHouseholdAs(did, data.householdId, data.label));
  });
