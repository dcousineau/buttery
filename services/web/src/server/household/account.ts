import { createServerFn } from "@tanstack/react-start";
import * as z from "zod";
import type { HouseholdAccountView, HouseholdActionResult } from "#/lib/api/types";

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
