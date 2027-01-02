import { mintTid } from "@buttery/pipeline-contract/tid";
import type { Pool, PoolClient } from "pg";

/**
 * `$2` is the record key the boxed recipe will have in the household's space. A
 * household with a group gets a `stale` row, meaning a write is owed: this
 * service holds no group session, so the web app makes that write on the next
 * request from the household (`server/household/box-sync.ts`). One key serves
 * every household here because each has a repo of its own.
 */
const AUTOIMPORT_RECIPE_SQL = `
insert into household_recipe (household_id, recipe_id, added_by_did, publish_state, rkey)
select hm.household_id, r.id, r.did,
       case when hg.household_id is null then 'draft' else 'stale' end,
       case when hg.household_id is null then null else $2 end
  from recipe r
  join household_member hm on hm.did = r.did and hm.autoimport_my_recipes = true
  left join household_group hg on hg.household_id = hm.household_id
 where r.id = $1
   and r.visibility = 'public'
   and hm.deleted_at is null
   and hm.tombstoned = false
   and not exists (
     select 1 from household_recipe hr
     where hr.household_id = hm.household_id
       and hr.recipe_id = r.id
   )
on conflict do nothing
`;

/**
 * For a recipe that just advanced in the sync index, add it to every household
 * whose member published it and has autoimport enabled. This is intentionally a
 * single idempotent query rather than a queued job: the work is one insert with
 * a small join, and retrying the sync-repo job already covers failure cases.
 *
 * Runs best-effort inside the repo sweep: a failure here is logged but does not
 * fail the sync-repo job, because the recipe is already safely indexed and the
 * member-join backfill path will catch up later.
 */
export async function autoimportRecipeForMemberHouseholds(client: Pool | PoolClient, recipeId: string): Promise<number> {
  const res = await client.query(AUTOIMPORT_RECIPE_SQL, [recipeId, mintTid()]);
  return res.rowCount ?? 0;
}
