import type { HouseholdSync } from "#/lib/api/types";

/** Why a household change is waiting on an owner. Said wherever one is refused or held back. */
export const HOUSEHOLD_NEEDS_RECONNECTING = "An owner needs to reconnect this household’s account first. They can do that on the Household page.";

/**
 * What to tell someone whose recipe-box change is saved but has got no further,
 * or null when there is nothing for a person to do. `pending` is one of those: it
 * sorts itself out, and the recipe's badge says so meanwhile.
 */
export function householdSyncNotice(sync: HouseholdSync): string | null {
  return sync === "needs_reauth" ? `Saved in Buttery, but not to your household’s account yet. ${HOUSEHOLD_NEEDS_RECONNECTING}` : null;
}
