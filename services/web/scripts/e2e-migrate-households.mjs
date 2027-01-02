/* global console, URL */
// End-to-end check of `migrate:households`: a household as it stood before groups is
// put into Postgres, the real command is run on it, and Postgres, the group host and
// the app are asked what they hold. LOCAL STACK ONLY.
//
//   node services/web/scripts/e2e-migrate-households.mjs [--shots=<dir>]
//
// Every run of the command names its household, so no other one is touched.
// Re-runnable: it deletes its rows at the end; its group stays on the local host.
import { execFile } from "node:child_process";
import { APP, CHEF, HOST, SOUS, act, check, db, householdNamed, one, recordsIn, run, same, shot, signIn, title, until, xrpc } from "./e2e-household-lib.mjs";
import { CAKE, COLL, COLLECTION, HH, NAME, ORPHAN, PIE, RECIPES, SAVED_RECIPE, SOUP, SOURCE, membersOnHost, open, seed, stamp, states, unseed } from "./e2e-old-household.mjs";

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

const INDEX_COLUMNS = ["group_handle", "rkey", "record_cid", "publish_state", "space_revision", "space_image", "space_cid"];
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
  check("exits 0, and says sous is waiting", first.code === 0 && first.out.includes(`WAITING: ${SOUS.handle}`), first);
  const home = await householdNamed(NAME);
  check("it has a group, through chef", home.state === "active" && home.authorized_by_did === CHEF.did, home);
  const named = await xrpc(HOST, "com.atproto.identity.resolveHandle", { params: { handle: `e2e-old-kitchen-${stamp}.household.test` } });
  check("its handle was made from the household's name", named.body.did === home.group_did, named);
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
  check("exits 0, and joins sous", second.code === 0 && second.out.includes(`${SOUS.handle} joined the group as member`), second);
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
  await chef.goto(`${APP}/settings/household`, { waitUntil: "networkidle" });
  await title(chef, NAME).waitFor();
  check("settings show the account as connected", (await chef.getByRole("button", { name: "Reconnect household account" }).count()) === 0);
  await sous.goto(`${APP}/household/recipes/${CAKE}`, { waitUntil: "networkidle" });
  await act(sous.getByRole("button", { name: /^Favorite/ }), sous.getByRole("button", { name: /favorite/i, pressed: true }));
  const favourite = await until("sous's favourite", async () => (await recordsIn(home, SAVED_RECIPE, CHEF)).get(keys[CAKE])?.favorite);
  check("the app can write to it: sous's favourite is on the host", favourite === true);

  console.log("\n== clean up ==");
  await chef.goto(`${APP}/settings/household`, { waitUntil: "networkidle" });
  await chef.getByRole("button", { name: "Delete household" }).click();
  await chef.getByRole("dialog").getByRole("button", { name: "Delete household" }).click();
  await until("the household to go", async () => (await householdNamed(NAME)).deleted_at);
  await unseed();
});
