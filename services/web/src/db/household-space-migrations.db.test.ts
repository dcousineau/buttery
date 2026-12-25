import type { Kysely, Transaction } from "kysely";
import { sql } from "kysely";
import { afterAll, describe, expect, it } from "vitest";
import type { DB } from "#/db/types";
import * as relabel from "./migrations/1798171760035_recipe_visibility_draft_public";
import * as spaceIndex from "./migrations/1798171760564_household_space_index";

/**
 * The preservation guarantee of spaces plan §6.1: the migrations add columns and
 * tables, relabel `private` recipes `draft`, and change nothing else.
 *
 * Postgres DDL is transactional, so this runs the REAL migrations over the REAL
 * old shape: inside one transaction it applies both `down`s, seeds rows the way
 * the app wrote them before the change, fingerprints every table the migrations
 * touch or neighbour, applies both `up`s, and fingerprints again. The transaction
 * always rolls back, so the database it ran against is left as it was.
 *
 * What it proves: over the seeded rows plus whatever the database already held,
 * no row is added, lost or altered in any pre-existing column but
 * `recipe.visibility`. What it does not: anything about a production-sized
 * table — no timing, no lock behaviour under load.
 *
 * Needs a real Postgres with migrations applied. Skips cleanly without one.
 */

function announceSkip(reason: string): void {
  process.stderr.write(`\nSKIPPING household-space migration tests — ${reason}.\nRun them against the local dev stack with \`pnpm test:db\`.\n\n`);
}

async function connectOrSkip(): Promise<Kysely<DB> | null> {
  if (!process.env.DATABASE_URL) {
    announceSkip("DATABASE_URL is not set");
    return null;
  }
  const { getDb } = await import("#/lib/db");
  const db = getDb();
  try {
    await Promise.race([
      sql`select 1 from household_group limit 0`.execute(db),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timed out after 5s")), 5_000).unref?.()),
    ]);
    return db;
  } catch (error) {
    announceSkip(`no reachable migrated database (${error instanceof Error ? error.message : String(error)})`);
    await db.destroy().catch(() => {});
    return null;
  }
}

const db = await connectOrSkip();

afterAll(async () => {
  await db?.destroy().catch(() => {});
});

// --- fixture -------------------------------------------------------------

const RUN = crypto.randomUUID();
const HH = `hh-mig-${RUN}`;
const DID = `did:test:mig-${RUN}`;
const R_PRIVATE = `rec-mig-private-${RUN}`;
const R_DRAFT = `rec-mig-draft-${RUN}`;
const R_PUBLIC = `rec-mig-public-${RUN}`;
const SEEDED = [R_PRIVATE, R_DRAFT, R_PUBLIC];
const COLLECTION = `col-mig-${RUN}`;

/** Rows as they were written before the change: the insert lists name no new column. */
async function seedOldShape(trx: Transaction<DB>): Promise<void> {
  await trx.insertInto("household").values({ id: HH, name: "Migration Test", created_by_did: DID }).execute();
  await trx
    .insertInto("household_member")
    .values([
      { household_id: HH, did: DID, role: "owner" },
      { household_id: HH, did: `${DID}-2`, role: "member", invited_by_did: DID },
    ])
    .execute();
  await trx
    .insertInto("recipe")
    .values([
      { id: R_PRIVATE, origin: "local", visibility: "private", name: "Import", description: "From an export.", total_time_seconds: 900 },
      { id: R_DRAFT, origin: "local", visibility: "draft", name: "Handwritten" },
      { id: R_PUBLIC, origin: "local", visibility: "public", name: "Published", did: DID, rkey: R_PUBLIC, uri: `at://${DID}/exchange.recipe.recipe/${R_PUBLIC}`, cid: "bafy-mig" },
    ])
    .execute();
  await trx.insertInto("recipe_ingredient").values({ recipe_id: R_PRIVATE, ordinal: 0, text: "1 onion" }).execute();
  await trx.insertInto("recipe_instruction").values({ recipe_id: R_PRIVATE, ordinal: 0, text: "Chop." }).execute();
  await trx
    .insertInto("household_recipe")
    .values(SEEDED.map((recipe_id) => ({ household_id: HH, recipe_id, added_by_did: DID, favorite: recipe_id === R_DRAFT })))
    .execute();
  await trx.insertInto("household_recipe_note").values({ household_id: HH, recipe_id: R_PRIVATE, author_did: DID, body: "Less salt." }).execute();
  await trx
    .insertInto("household_recipe_meta")
    .values({ household_id: HH, recipe_id: R_PRIVATE, ns: "import", key: "importer", value: JSON.stringify("paprika") })
    .execute();
  await trx.insertInto("recipe_collection").values({ id: COLLECTION, household_id: HH, name: "Weeknights", position: 0, created_by_did: DID }).execute();
  await trx
    .insertInto("recipe_collection_entry")
    .values(SEEDED.map((recipe_id, position) => ({ collection_id: COLLECTION, household_id: HH, recipe_id, position, added_by_did: DID })))
    .execute();
}

/** Each table the plan promises to preserve → the columns that may differ after the migrations. */
const PRESERVED: Record<string, string[]> = {
  recipe: ["visibility"],
  recipe_ingredient: [],
  recipe_instruction: [],
  household: [],
  household_member: [],
  household_recipe: ["rkey", "record_cid", "publish_state", "overrides"],
  household_recipe_note: [],
  household_recipe_meta: [],
  recipe_collection: ["space_cid", "publish_state"],
  recipe_collection_entry: [],
  meal_plan_entry: [],
  grocery_item: [],
  household_preference: [],
};

/** Row count plus a hash over every column of every row, bar the exempt ones. */
async function fingerprint(trx: Transaction<DB>): Promise<Record<string, { rows: number; hash: string | null }>> {
  const out: Record<string, { rows: number; hash: string | null }> = {};
  for (const [table, exempt] of Object.entries(PRESERVED)) {
    const { rows } = await sql<{ rows: number; hash: string | null }>`
      select count(*)::int as rows, md5(string_agg(row_hash, '' order by row_hash)) as hash
        from (select md5((to_jsonb(t) - ${exempt}::text[])::text) as row_hash from ${sql.table(table)} t) hashed
    `.execute(trx);
    out[table] = rows[0];
  }
  return out;
}

const visibilities = async (trx: Transaction<DB>): Promise<Record<string, string>> =>
  Object.fromEntries((await trx.selectFrom("recipe").select(["id", "visibility"]).execute()).map((row) => [row.id, row.visibility]));

/** Run `body` over the pre-migration schema, seeded, and always roll back. */
async function onOldSchema(body: (trx: Transaction<DB>) => Promise<void>): Promise<void> {
  const rollback = new Error("rollback");
  await db!
    .transaction()
    .execute(async (trx) => {
      await spaceIndex.down(trx);
      await relabel.down(trx);
      await seedOldShape(trx);
      await body(trx);
      throw rollback;
    })
    .catch((error: unknown) => {
      if (error !== rollback) throw error;
    });
}

// --- tests ---------------------------------------------------------------

describe.skipIf(!db)(db ? "household space migrations (§6.1)" : "household space migrations (§6.1) — SKIPPED", () => {
  it("preserves every existing row and relabels only `private`", async () => {
    await onOldSchema(async (trx) => {
      const before = await fingerprint(trx);
      const wasVisibility = await visibilities(trx);
      expect(wasVisibility).toMatchObject({ [R_PRIVATE]: "private", [R_DRAFT]: "draft", [R_PUBLIC]: "public" });

      await relabel.up(trx);
      await spaceIndex.up(trx);

      expect(await fingerprint(trx)).toEqual(before);
      const relabelled = Object.fromEntries(Object.entries(wasVisibility).map(([id, was]) => [id, was === "private" ? "draft" : was]));
      expect(await visibilities(trx)).toEqual(relabelled);
    });
  });

  it("starts every existing row as a draft with nothing written to a space", async () => {
    await onOldSchema(async (trx) => {
      await relabel.up(trx);
      await spaceIndex.up(trx);

      const boxed = await trx.selectFrom("household_recipe").select(["rkey", "record_cid", "publish_state", "overrides"]).where("household_id", "=", HH).execute();
      expect(boxed).toEqual(SEEDED.map(() => ({ rkey: null, record_cid: null, publish_state: "draft", overrides: null })));
      const collection = await trx.selectFrom("recipe_collection").select(["space_cid", "publish_state"]).where("id", "=", COLLECTION).executeTakeFirstOrThrow();
      expect(collection).toEqual({ space_cid: null, publish_state: "draft" });
      expect(await trx.selectFrom("household_group").selectAll().where("household_id", "=", HH).execute()).toEqual([]);
      expect(await trx.selectFrom("household_space_pending_delete").selectAll().where("household_id", "=", HH).execute()).toEqual([]);
    });
  });

  it("no longer accepts `private`", async () => {
    await expect(
      db!.transaction().execute((trx) => trx.insertInto("recipe").values({ id: R_PRIVATE, origin: "local", visibility: "private", name: "Import" }).execute()),
    ).rejects.toMatchObject({ constraint: "recipe_visibility_check" });
  });
});
