import { Pool, type PoolClient } from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { autoimportRecipeForMemberHouseholds } from "#/queues/atproto-sync/lib/autoimport.ts";

/**
 * What an autoimported recipe owes its household. Needs a real migrated Postgres,
 * and skips with a message without one, like `render.db.test.ts`. Each test runs
 * in a transaction that is rolled back.
 *
 *   pnpm --filter @buttery/pipeline test:db
 */

async function connectOrSkip(): Promise<Pool | null> {
  const skip = (reason: string) => {
    process.stderr.write(`\nSKIPPING atproto-sync autoimport DB tests — ${reason}.\n\n`);
    return null;
  };
  if (!process.env.DATABASE_URL) return skip("DATABASE_URL is not set");
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5_000 });
  try {
    await pool.query("select rkey, publish_state from household_recipe limit 0");
    return pool;
  } catch (error) {
    await pool.end().catch(() => {});
    return skip(`no reachable migrated database (${error instanceof Error ? error.message : String(error)})`);
  }
}

const pool = await connectOrSkip();
const RUN = Date.now().toString(36);
const DID = `did:test:autoimport-${RUN}`;
const RECIPE = `autoimport-${RUN}`;

describe.skipIf(!pool)("autoimportRecipeForMemberHouseholds", () => {
  let client: PoolClient;

  beforeEach(async () => {
    client = await pool!.connect();
    await client.query("begin");
    await client.query("insert into recipe (id, origin, visibility, name, did, rkey) values ($1, 'sync', 'public', 'Pie', $2, $1)", [RECIPE, DID]);
    for (const id of [`grouped-${RUN}`, `groupless-${RUN}`]) {
      await client.query("insert into household (id, name, created_by_did) values ($1, 'Kitchen', $2)", [id, DID]);
      await client.query("insert into household_member (household_id, did, role) values ($1, $2, 'owner')", [id, DID]);
    }
    await client.query("insert into household_group (household_id, group_did, host, authorized_by_did) values ($1, $2, 'http://fake.host', $3)", [
      `grouped-${RUN}`,
      `did:test:group-${RUN}`,
      DID,
    ]);
  });
  afterEach(async () => {
    await client.query("rollback");
    client.release();
  });
  afterAll(() => pool?.end());

  const rows = async () =>
    (await client.query("select household_id, publish_state, rkey from household_recipe where recipe_id = $1 order by household_id", [RECIPE])).rows as {
      household_id: string;
      publish_state: string;
      rkey: string | null;
    }[];

  it("owes the space a write only where the household has a group", async () => {
    expect(await autoimportRecipeForMemberHouseholds(client, RECIPE)).toBe(2);
    expect(await rows()).toEqual([
      { household_id: `grouped-${RUN}`, publish_state: "stale", rkey: expect.stringMatching(/^[2-7a-z]{13}$/) as string },
      { household_id: `groupless-${RUN}`, publish_state: "draft", rkey: null },
    ]);
  });

  it("skips a household the publisher has left", async () => {
    await client.query("update household_member set deleted_at = now() where household_id = $1", [`grouped-${RUN}`]);
    expect(await autoimportRecipeForMemberHouseholds(client, RECIPE)).toBe(1);
    expect(await rows()).toMatchObject([{ household_id: `groupless-${RUN}` }]);
  });

  it("leaves a recipe already in the box alone", async () => {
    await autoimportRecipeForMemberHouseholds(client, RECIPE);
    const before = await rows();
    expect(await autoimportRecipeForMemberHouseholds(client, RECIPE)).toBe(0);
    expect(await rows()).toEqual(before);
  });
});
