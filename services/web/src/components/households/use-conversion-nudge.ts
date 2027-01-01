import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { keys } from "#/lib/api/keys";
import { conversionNudgeQuery } from "#/lib/api/queries";
import { useActiveHouseholdId } from "#/lib/offline/use-household";

/**
 * True when the caller owns a household that has no group yet, so the chrome
 * points them at settings. False while unknown: a banner that flashes in and
 * out on every load is worse than one that arrives a moment late.
 */
export function useConversionNudge(): boolean {
  const householdId = useActiveHouseholdId();
  const { data } = useQuery({ ...conversionNudgeQuery(householdId ?? ""), enabled: householdId !== null });
  return data?.convert === true;
}

/** Ask again, after something that may have converted the household. */
export function useRefreshConversionNudge(): () => Promise<void> {
  const queryClient = useQueryClient();
  const householdId = useActiveHouseholdId();
  return useCallback(async () => {
    if (householdId) await queryClient.invalidateQueries({ queryKey: keys.household.conversion(householdId) });
  }, [queryClient, householdId]);
}
