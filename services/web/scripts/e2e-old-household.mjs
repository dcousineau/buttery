/* global process, Buffer */
// A household as it stood before groups, put straight into Postgres: chef's, with
// sous in it, three recipes and a collection. Shared by the two checks that convert
// one, from the command line and from settings. LOCAL STACK ONLY.
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { APP, CHEF, SOUS, askHost, db, spaceOf } from "./e2e-household-lib.mjs";

export const SAVED_RECIPE = "recipes.buttery.savedRecipe";
export const COLLECTION = "recipes.buttery.collection";
export const stamp = Date.now().toString(36);
export const NAME = `E2E old kitchen ${stamp}`;
export const [HH, ORPHAN, COLL] = ["hh", "orphan", "coll"].map((name) => `01E2EMIG${name}${stamp}`);
export const [PIE, SOUP, CAKE] = ["pie", "soup", "cake"].map((name) => `e2e-mig-${name}-${stamp}`);
export const RECIPES = [PIE, SOUP, CAKE];
export const PHOTO = `uploads/e2e-mig-${stamp}.png`;
export const ELSEWHERE = "did:plc:ewvi7nxzyoun6zhxrhs64oiz";
export const SOURCE = { uri: `at://${ELSEWHERE}/exchange.recipe.recipe/${PIE}`, cid: "bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm" };
export const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

export const states = async () =>
  (
    await db.query("select publish_state from household_recipe where household_id = $1 union all select publish_state from recipe_collection where household_id = $1", [HH])
  ).rows.map((row) => row.publish_state);
/** The group's members and their roles, as the host has them. */
export const membersOnHost = async (home) => {
  const { group } = spaceOf(home);
  const { body } = await askHost(CHEF, "org.atgrp.internal.listSpaceRecords", { group, space: `at:space/${group}/org.atgrp.members/self`, collection: "org.atgrp.membership" });
  return Object.fromEntries(body.records.map((r) => [r.rkey ?? r.uri.split("/").at(-1), (r.value ?? r.record)?.roles]));
};

/** Rows as they stood before groups: no record keys, no group, everything a draft. */
export async function seed() {
  await db.query("insert into household (id, name, created_by_did) values ($1, $2, $3), ($4, $5, $6)", [HH, NAME, CHEF.did, ORPHAN, `${NAME} (away)`, ELSEWHERE]);
  await db.query("insert into household_member (household_id, did, role) values ($1, $2, 'owner'), ($1, $3, 'member'), ($4, $5, 'owner')", [
    HH,
    CHEF.did,
    SOUS.did,
    ORPHAN,
    ELSEWHERE,
  ]);
  await db.query("insert into recipe (id, origin, visibility, name, did, rkey, uri, cid) values ($1, 'sync', 'public', $1, $2, $1, $3, $4)", [
    PIE,
    ELSEWHERE,
    SOURCE.uri,
    SOURCE.cid,
  ]);
  for (const id of [SOUP, CAKE]) {
    await db.query("insert into recipe (id, origin, visibility, name) values ($1, 'local', 'draft', $1)", [id]);
    await db.query("insert into recipe_ingredient (recipe_id, ordinal, text) values ($1, 0, 'water')", [id]);
    await db.query("insert into recipe_instruction (recipe_id, ordinal, text) values ($1, 0, 'Heat.')", [id]);
  }
  const bucket = new S3Client({
    endpoint: process.env.BLOB_S3_ENDPOINT,
    region: process.env.BLOB_S3_REGION,
    forcePathStyle: true,
    credentials: { accessKeyId: process.env.BLOB_S3_ACCESS_KEY_ID, secretAccessKey: process.env.BLOB_S3_SECRET_ACCESS_KEY },
  });
  await bucket.send(new PutObjectCommand({ Bucket: process.env.BLOB_S3_BUCKET, Key: PHOTO, Body: PNG, ContentType: "image/png" }));
  await db.query("insert into recipe_pending_image (recipe_id, object_key, mime, alt) values ($1, $2, 'image/png', 'A cake')", [CAKE, PHOTO]);
  for (const id of RECIPES)
    await db.query("insert into household_recipe (household_id, recipe_id, added_by_did, favorite) values ($1, $2, $3, $4)", [HH, id, SOUS.did, id === SOUP]);
  await db.query("insert into household_recipe_note (household_id, recipe_id, author_did, body) values ($1, $2, $3, 'More salt')", [HH, SOUP, SOUS.did]);
  await db.query("insert into recipe_collection (id, household_id, name, position, created_by_did) values ($1, $2, $3, 0, $4)", [COLL, HH, `Weeknights ${stamp}`, CHEF.did]);
  for (const [position, id] of [CAKE, PIE].entries()) {
    await db.query("insert into recipe_collection_entry (collection_id, household_id, recipe_id, position, added_by_did) values ($1, $2, $3, $4, $5)", [
      COLL,
      HH,
      id,
      position,
      CHEF.did,
    ]);
  }
}

/** Open the seeded household, whichever one signing in chose. */
export async function open(page, person) {
  await db.query('update session set active_household_id = $1 where "userId" = (select id from "user" where did = $2)', [HH, person.did]);
  await page.goto(`${APP}/household/recipes`, { waitUntil: "networkidle" });
}

/** Delete what `seed` made. A group made for it stays on the local host. */
export async function unseed() {
  await db.query("delete from household where id = any($1)", [[HH, ORPHAN]]);
  await db.query("delete from recipe where id = any($1)", [RECIPES]);
}
