/* global process, console, Buffer, URL */
// End-to-end check of `migrate:households`: a household as it stood before groups is
// put into Postgres, the real command is run on it, and Postgres, the group host and
// the app are asked what they hold. LOCAL STACK ONLY.
//
//   node services/web/scripts/e2e-migrate-households.mjs [--shots=<dir>]
//
// Every run of the command names its household, so no other one is touched.
// Re-runnable: it deletes its rows at the end; its group stays on the local host.
import { execFile } from "node:child_process";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { APP, CHEF, SOUS, act, askHost, check, db, householdNamed, one, recordsIn, run, same, shot, signIn, spaceOf, title, until } from "./e2e-household-lib.mjs";

const SAVED_RECIPE = "recipes.buttery.savedRecipe";
const COLLECTION = "recipes.buttery.collection";
const stamp = Date.now().toString(36);
const NAME = `E2E old kitchen ${stamp}`;
const [HH, ORPHAN, COLL] = ["hh", "orphan", "coll"].map((name) => `01E2EMIG${name}${stamp}`);
const [PIE, SOUP, CAKE] = ["pie", "soup", "cake"].map((name) => `e2e-mig-${name}-${stamp}`);
const RECIPES = [PIE, SOUP, CAKE];
const PHOTO = `uploads/e2e-mig-${stamp}.png`;
const ELSEWHERE = "did:plc:ewvi7nxzyoun6zhxrhs64oiz";
const SOURCE = { uri: `at://${ELSEWHERE}/exchange.recipe.recipe/${PIE}`, cid: "bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm" };
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

/** Run the command as an operator would, and show what it says. */
function migrate(...flags) {
  const args = ["--filter", "@buttery/web", "migrate:households", ...flags];
  console.log(`\n$ pnpm ${args.join(" ")}`);
  return new Promise((resolve) => {
    execFile("pnpm", args, { cwd: new URL("../../..", import.meta.url).pathname }, (err, stdout, stderr) => {
      console.log(`${stdout}${stderr}(exit ${err ? err.code : 0})\n`);
      resolve({ code: err ? err.code : 0, out: stdout + stderr });
    });
  });
}

const INDEX_COLUMNS = ["rkey", "record_cid", "publish_state", "space_revision", "space_image", "space_cid"];
/** One hash per table of the household's rows, with or without the space index. */
async function hashes({ index }) {
  const tables = {
    household: "id = $1",
    household_member: "household_id = $1",
    household_recipe: "household_id = $1",
    household_recipe_note: "household_id = $1",
    recipe_collection: "household_id = $1",
    recipe_collection_entry: "household_id = $1",
    ...(index ? { household_group: "household_id = $1" } : {}),
    recipe: "id in (select recipe_id from household_recipe where household_id = $1)",
    recipe_ingredient: "recipe_id in (select recipe_id from household_recipe where household_id = $1)",
    recipe_instruction: "recipe_id in (select recipe_id from household_recipe where household_id = $1)",
    recipe_pending_image: "recipe_id in (select recipe_id from household_recipe where household_id = $1)",
  };
  const found = {};
  for (const [table, where] of Object.entries(tables)) {
    const row = await one(
      `select count(*)::int as n, md5(string_agg(r, '|' order by r)) as hash from (select (to_jsonb(t) - $2::text[])::text as r from ${table} t where ${where}) rows`,
      [HH, index ? [] : INDEX_COLUMNS],
    );
    found[table] = `${row.n} ${row.hash}`;
  }
  return found;
}
const sessions = async () => (await db.query('select key, md5(value) as hash, "updatedAt" from atproto_oauth_session order by key')).rows;
const states = async () =>
  (
    await db.query("select publish_state from household_recipe where household_id = $1 union all select publish_state from recipe_collection where household_id = $1", [HH])
  ).rows.map((row) => row.publish_state);
const membersOnHost = async (home) => {
  const { group } = spaceOf(home);
  const { body } = await askHost(CHEF, "org.atgrp.internal.listSpaceRecords", { group, space: `at:space/${group}/org.atgrp.members/self`, collection: "org.atgrp.membership" });
  return Object.fromEntries(body.records.map((r) => [r.rkey ?? r.uri.split("/").at(-1), (r.value ?? r.record)?.roles]));
};

/** Rows as they stood before groups: no record keys, no group, everything a draft. */
async function seed() {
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
async function open(page, person) {
  await db.query('update session set active_household_id = $1 where "userId" = (select id from "user" where did = $2)', [HH, person.did]);
  await page.goto(`${APP}/household/recipes`, { waitUntil: "networkidle" });
}

await run(async () => {
  console.log("\n== a household from before groups ==");
  const chef = await signIn(CHEF);
  const sous = await signIn(SOUS);
  await seed();
  await open(chef, CHEF);
  check("the app shows its recipes as drafts", (await chef.getByRole("img", { name: "Draft — only in Buttery" }).count()) > 0);
  await shot(chef, "before");

  console.log("\n== dry run ==");
  const [everything, content, tokens] = [await hashes({ index: true }), await hashes({ index: false }), await sessions()];
  const dry = await migrate("--dry-run", "--household", HH);
  check("exits 0, and says what it would do", dry.code === 0 && dry.out.includes("would write 3 recipes and 1 collection"), dry);
  check("no row changed", same(await hashes({ index: true }), everything) && same(await sessions(), tokens));

  console.log("\n== an owner nobody can act for ==");
  const orphan = await migrate("--household", ORPHAN);
  check("is skipped, which is not a failure", orphan.code === 0 && orphan.out.includes("SKIPPED"), orphan);
  check("and gets no group", !(await one("select 1 from household_group where household_id = $1", [ORPHAN])));

  console.log("\n== the real run, while sous has no session ==");
  await db.query("update atproto_oauth_session set key = $2 where key = $1", [SOUS.did, `aside:${SOUS.did}`]);
  let first;
  try {
    first = await migrate("--household", HH);
  } finally {
    await db.query("update atproto_oauth_session set key = $1 where key = $2", [SOUS.did, `aside:${SOUS.did}`]);
  }
  check("exits 0, and says sous is waiting", first.code === 0 && first.out.includes("WAITING: sous.test"), first);
  const home = await householdNamed(NAME);
  check("it has a group, through chef", home.state === "active" && home.authorized_by_did === CHEF.did, home);
  check("only chef is in the group", same(await membersOnHost(home), { [CHEF.did]: ["admin", "member"] }), await membersOnHost(home));
  check("every row says it is written", (await states()).every((state) => state === "synced") && (await states()).length === 4, await states());
  check("no row's content changed", same(await hashes({ index: false }), content));

  console.log("\n== what the host holds ==");
  const recipes = await recordsIn(home, SAVED_RECIPE, CHEF);
  const keys = Object.fromEntries((await db.query("select recipe_id, rkey from household_recipe where household_id = $1", [HH])).rows.map((row) => [row.recipe_id, row.rkey]));
  check("three recipes", recipes.size === 3, [...recipes.keys()]);
  const pie = recipes.get(keys[PIE]);
  check("the public one is a link", pie?.source?.uri === SOURCE.uri && pie.source.cid === SOURCE.cid && !pie.recipe, pie);
  const soup = recipes.get(keys[SOUP]);
  check("the draft is whole, with its note and favourite", soup?.recipe?.name === SOUP && soup.note === "More salt" && soup.favorite === true && soup.addedBy === SOUS.did, soup);
  check("the photo went too", JSON.stringify(recipes.get(keys[CAKE])?.recipe?.embed ?? null).includes("image/png"), recipes.get(keys[CAKE]));
  const collection = (await recordsIn(home, COLLECTION, CHEF)).get(COLL);
  check(
    "the collection keeps its order",
    same(
      collection?.items.map((item) => item.savedRecipe),
      [keys[CAKE], keys[PIE]],
    ),
    collection,
  );

  console.log("\n== again, now sous has a session ==");
  const second = await migrate("--household", HH);
  check("exits 0, and joins sous", second.code === 0 && second.out.includes("sous.test joined the group as member"), second);
  check("both are in the group", same((await membersOnHost(home))[SOUS.did], ["member"]), await membersOnHost(home));

  console.log("\n== and once more ==");
  const [rows, onHost] = [await hashes({ index: true }), JSON.stringify([...recipes])];
  const third = await migrate("--household", HH);
  check("there is nothing to do", third.code === 0 && third.out.includes("nothing to do: 1"), third);
  check("nothing changed, here or on the host", same(await hashes({ index: true }), rows) && JSON.stringify([...(await recordsIn(home, SAVED_RECIPE, SOUS))]) === onHost);

  console.log("\n== both open it in the app ==");
  for (const [who, page, person] of [
    ["chef", chef, CHEF],
    ["sous", sous, SOUS],
  ]) {
    await open(page, person);
    const seen = [];
    for (const id of RECIPES) seen.push(await page.getByText(id).count());
    check(`${who} sees every recipe, and no draft`, seen.every((n) => n > 0) && (await page.getByRole("img", { name: "Draft — only in Buttery" }).count()) === 0, seen);
    check(`${who} sees what is household only`, (await page.getByRole("img", { name: "Household only" }).count()) > 0);
    await shot(page, `after-${who}`);
  }
  await chef.goto(`${APP}/households`, { waitUntil: "networkidle" });
  await title(chef, NAME).waitFor();
  check("settings show the account as connected", (await chef.getByRole("button", { name: "Reconnect household account" }).count()) === 0);
  await sous.goto(`${APP}/household/recipes/${CAKE}`, { waitUntil: "networkidle" });
  await act(sous.getByRole("button", { name: /^Favorite/ }), sous.getByRole("button", { name: /favorite/i, pressed: true }));
  const favourite = await until("sous's favourite", async () => (await recordsIn(home, SAVED_RECIPE, CHEF)).get(keys[CAKE])?.favorite);
  check("the app can write to it: sous's favourite is on the host", favourite === true);

  console.log("\n== clean up ==");
  await chef.goto(`${APP}/households`, { waitUntil: "networkidle" });
  await chef.getByRole("button", { name: "Delete household" }).click();
  await chef.getByRole("dialog").getByRole("button", { name: "Delete household" }).click();
  await until("the household to go", async () => (await householdNamed(NAME)).deleted_at);
  await db.query("delete from household where id = any($1)", [[HH, ORPHAN]]);
  await db.query("delete from recipe where id = any($1)", [RECIPES]);
});
