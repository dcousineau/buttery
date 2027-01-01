/**
 * The `queryOptions` factories — the offline boundary, written down (§4.1).
 *
 * **A route is offline-capable if and only if its data comes from a factory in
 * this file.** There is no third state. A route reading through a plain loader
 * is online-only, and that is fine until it crosses the boundary; a route
 * reading through a factory gets the persister, refetch-on-reconnect, prefix
 * invalidation and the mini-mirror, all of them, together.
 *
 * Every factory takes `householdId` as its first argument and puts it in the key
 * only (§2.4). The server never sees it: it reads the active household from the
 * session. The client needs it so that switching households cannot serve one
 * household's rows to another — a privacy failure, not a cache miss.
 *
 * `useSuspenseQuery(...)` in the component, `ensureQueryData(...)` in the loader,
 * both handed the *same* factory call. That pairing is what makes SSR stream and
 * the client hydrate off one cache entry instead of two.
 */

import { queryOptions } from "@tanstack/react-query";
import type { PlanDate } from "#/lib/plan/week";
import { keys } from "./keys";
import type { RandomizerFilters } from "./types";
import * as api from "./transport";

/**
 * A recipe box changes when someone in the household adds to it, which is rare
 * on the scale of a shopping trip — but the list is also the mirror's work queue
 * (§4.6), so it is the one read worth keeping warm.
 */
export function householdRecipesQuery(householdId: string) {
  return queryOptions({
    queryKey: keys.household.recipes(householdId),
    queryFn: () => api.listHouseholdRecipes(),
  });
}

/**
 * One recipe's full detail. `null` is a real, cacheable answer here ("not in
 * your box"), not an error — the detail route renders a specific empty state
 * for it, and caching it stops the mirror from re-requesting a recipe that was
 * removed from the box while it was walking the list.
 */
export function householdRecipeQuery(householdId: string, recipeId: string) {
  return queryOptions({
    queryKey: keys.household.recipe(householdId, recipeId),
    queryFn: () => api.getHouseholdRecipe(recipeId),
  });
}

/**
 * Every collection in the household, each with its ordered membership
 * (collections plan §6).
 *
 * Its presence in this file is the point: collections are offline-readable, and
 * that is intended. The recipes ledger is already cached beside it, and the two
 * together are everything the scoped views, the chips and the counts need — a
 * household can browse "Weeknights" on a phone with no signal. Writes stay
 * online-only (`OFFLINE_WRITE_HINT`), the same rule every other M1 write
 * follows.
 */
export function householdCollectionsQuery(householdId: string) {
  return queryOptions({
    queryKey: keys.household.collections(householdId),
    queryFn: () => api.listCollections(),
  });
}

/**
 * A plan week. `week` is `undefined` for "whatever the server calls this week",
 * which is a distinct cache entry from any dated one — the server resolves it
 * against the household's timezone and week-start day, so the client cannot
 * compute the equivalent date without duplicating that logic. The key spells it
 * `"current"` rather than leaving a hole in the tuple.
 *
 * Because of that, one week can sit in the cache twice (once as `"current"`,
 * once as its date). Reads tolerate the duplicate; **invalidation must not** —
 * see `keys.household.planAll` for why every plan write invalidates the whole
 * plan prefix instead of the key it was built with.
 */
export function mealPlanWeekQuery(householdId: string, week: PlanDate | undefined) {
  return queryOptions({
    queryKey: keys.household.plan(householdId, week),
    queryFn: () => api.getMealPlanWeek(week),
  });
}

/**
 * The shopping list. The single best offline read in the app: it is looked at in
 * a store, on a phone, on the one network the household does not control.
 *
 * A shorter `staleTime` than the client default, because the list is the surface
 * two people touch simultaneously (grocery plan D12) and a stale row here is a
 * duplicate purchase rather than a cosmetic lag.
 */
export function groceryListQuery(householdId: string) {
  return queryOptions({
    queryKey: keys.household.grocery(householdId),
    queryFn: () => api.getGroceryList(),
    staleTime: 10_000,
  });
}

/**
 * The caller's memberships — **their role is the only thing this is for**.
 *
 * Collections gate publish, unpublish and delete on `assertMember(…, "owner")`
 * (collections plan §2.8), and the UI has to hide those controls rather than let
 * a member find them by failure. Nothing else in the session carries a role:
 * `ensureActiveHousehold` answers an id and a name, and the members list is a
 * different, household-scoped read.
 *
 * It is household-independent and survives a household switch (`keys.me`), which
 * is also why it takes no argument. Authorization still happens on the server —
 * this decides what to *draw*, never what is allowed.
 */
export function myHouseholdsQuery() {
  return queryOptions({
    queryKey: keys.me.households(),
    queryFn: () => api.listMyHouseholds(),
  });
}

/**
 * The randomizer pool (meal randomizer plan §4). One entry per distinct
 * filter set — changing a filter is a new key, not a refetch of the same
 * entry, which is exactly what §5.6 wants: the previous draw's result stays
 * on screen (component state, not this cache) while a filter change fetches
 * fresh underneath it.
 *
 * Deliberately opts OUT of the offline persister (`persister: undefined`,
 * overriding the client's default persister for this one query) — the
 * randomizer is online-only by design (plan §1.2: "must fail like the other
 * online-only surfaces … not throw"), and every other factory in this file is
 * offline-capable by construction (module doc). A stale pool served from a
 * disconnected phone could offer a recipe the household plan or box has since
 * changed out from under, which is a worse failure than the network error the
 * route's `OfflineRouteError` already knows how to show.
 */
export function randomizerPoolQuery(householdId: string, filters: RandomizerFilters) {
  return queryOptions({
    queryKey: keys.household.randomizer(householdId, filters),
    queryFn: () => api.getRandomizerPool(filters),
    persister: undefined,
  });
}

const ANNOUNCEMENT_REFRESH_MS = 5 * 60_000;

/**
 * The system announcement, or `null`. Polled so a tab left open all day still
 * hears about an outage. Opts out of the persister for the same reason as
 * {@link randomizerPoolQuery}: yesterday's outage must not greet someone offline.
 */
export function announcementQuery() {
  return queryOptions({
    queryKey: keys.announcement(),
    queryFn: () => api.getAnnouncement(),
    staleTime: ANNOUNCEMENT_REFRESH_MS,
    refetchInterval: ANNOUNCEMENT_REFRESH_MS,
    persister: undefined,
  });
}

/**
 * The keys for the remaining un-migrated resources (`household.members`,
 * `household.preferences`, the public browse surface) are reserved in `keys.ts`
 * but have no factory yet, on purpose: a factory here is a promise that the
 * resource is offline-capable, and those routes still read through plain
 * loaders (§4.1). They get their factory on the day they cross the boundary.
 */
