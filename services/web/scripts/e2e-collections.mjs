/* global console */
// End-to-end check of collections in the household space: two people keep one in the
// real app, and after each step Postgres and the group host are both asked what they
// hold. LOCAL STACK ONLY.
//
//   node services/web/scripts/e2e-collections.mjs [--shots=<dir>]
//
// Re-runnable: every run makes its own household and recipes, and deletes them at
// the end. As with e2e-households.mjs, its group stays behind on the local host.
import { APP, CHEF, PDS, SOUS, act, check, db, householdNamed, invite, makeHousehold, one, recordsIn, run, same, shot, signIn, until, xrpc } from "./e2e-household-lib.mjs";

const COLLECTION = "recipes.buttery.collection";
const SAVED_RECIPE = "recipes.buttery.savedRecipe";
const stamp = Date.now().toString(36);
const NAME = `E2E collections ${stamp}`;
const WEEKNIGHTS = `Weeknights ${stamp}`;
const SUNDAYS = `Sundays ${stamp}`;
const FEASTS = `Feasts ${stamp}`;
const [PIE, STEW, RICE, OLD] = ["pie", "stew", "rice", "old"].map((name) => `e2e-col-${name}-${stamp}`);
const ELSEWHERE = "did:plc:ewvi7nxzyoun6zhxrhs64oiz";
const CID = "bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm";

let home;
let id;
const rowOf = (collectionId) => one("select name, description, publish_state, space_cid, uri from recipe_collection where id = $1", [collectionId]);
const entriesOf = async (collectionId) =>
  (
    await db.query(
      "select e.recipe_id, hr.rkey from recipe_collection_entry e join household_recipe hr using (household_id, recipe_id) where e.collection_id = $1 order by e.position",
      [collectionId],
    )
  ).rows;

const savedRecipes = async () => [...(await recordsIn(home, SAVED_RECIPE, CHEF)).keys()].sort((a, b) => a.localeCompare(b));

/** Wait for the collection to be written, then check it holds these recipes, in order, in both places. */
async function checkCollection(label, { name, recipes, holds = () => true }) {
  // The page can show a change before the server has it, so wait for the content too.
  await until(label, async () => {
    const row = await rowOf(id);
    return row?.publish_state === "synced" && row.name === name && (await entriesOf(id)).length === recipes.length;
  }).catch(() => {});
  const row = await rowOf(id);
  const entries = await entriesOf(id);
  check(`${label}: Postgres has it, and says it is written`, row?.publish_state === "synced" && row.name === name && Boolean(row.space_cid), row);
  check(
    `${label}: Postgres has the right recipes`,
    same(
      entries.map((entry) => entry.recipe_id),
      recipes,
    ),
    entries,
  );
  const records = await recordsIn(home, COLLECTION, SOUS);
  const record = records.get(id);
  const agrees =
    record?.name === name &&
    same(
      record.items.map((item) => item.savedRecipe),
      entries.map((entry) => entry.rkey),
    );
  check(`${label}: the record on the host agrees`, agrees && holds(record), record ?? [...records.keys()]);
  return record;
}

async function openBox(page, collectionId) {
  await page.goto(`${APP}/household/recipes${collectionId ? `?c=${collectionId}` : ""}`, { waitUntil: "networkidle" });
  const show = page.getByRole("button", { name: "Show collections" });
  if (await show.isVisible()) await show.click();
}
const treeRow = (page, name) => page.getByRole("navigation", { name: "Recipe collections" }).getByRole("link", { name });
const dialog = (page) => page.getByRole("dialog");
async function openEdit(page, name) {
  await treeRow(page, name).hover();
  await page.getByRole("button", { name: `Edit ${name}` }).click();
  await dialog(page).getByRole("heading", { name: "Edit collection" }).waitFor();
}
async function openPicker(page, recipeId, name) {
  await page.goto(`${APP}/household/recipes/${recipeId}`, { waitUntil: "networkidle" });
  await page
    .getByRole("button", { name: /^(Add to a collection|Edit)$/ })
    .last()
    .click();
  return dialog(page).getByRole("checkbox", { name: new RegExp(name) });
}
// Forced: the drawn box sits over the real input, inside the same label.
const tick = (box) => box.click({ force: true });
/** Tick or untick `recipeId`'s place on the collection, from the recipe's own page. */
async function file(page, recipeId, name) {
  await tick(await openPicker(page, recipeId, name));
}
const save = (page) => dialog(page).getByRole("button", { name: "Save collection" });

await run(async () => {
  console.log(`\n== chef makes "${NAME}", and sous joins ==`);
  const chef = await signIn(CHEF);
  await makeHousehold(chef, NAME);
  home = await householdNamed(NAME);
  check("it has a group", home?.state === "active", home);
  const sous = await signIn(SOUS);
  await invite(chef, sous);
  for (const recipe of [PIE, STEW, RICE]) {
    // Stand in for recipes the sweep found, by a publisher in neither household.
    await db.query("insert into recipe (id, origin, visibility, name, did, rkey, uri, cid) values ($1, 'sync', 'public', $1, $2, $1, $3, $4)", [
      recipe,
      ELSEWHERE,
      `at://${ELSEWHERE}/exchange.recipe.recipe/${recipe}`,
      CID,
    ]);
    await chef.goto(`${APP}/household/recipes/${recipe}`, { waitUntil: "networkidle" });
    await act(chef.getByRole("button", { name: "Save to my box" }).first(), chef.getByRole("button", { name: /^Favorite/ }));
  }

  console.log("\n== chef makes a collection and adds recipes ==");
  await openBox(chef);
  await chef.getByRole("button", { name: "New collection" }).click();
  await chef.getByLabel("Name the new collection").fill(WEEKNIGHTS);
  await chef.getByLabel("Name the new collection").press("Enter");
  await treeRow(chef, WEEKNIGHTS).waitFor();
  id = (await until("the collection", () => one("select id from recipe_collection where household_id = $1 and name = $2", [home.id, WEEKNIGHTS]))).id;
  await checkCollection("made", { name: WEEKNIGHTS, recipes: [] });
  await file(chef, PIE, WEEKNIGHTS);
  await checkCollection("pie added", { name: WEEKNIGHTS, recipes: [PIE], holds: (r) => r.items[0].addedBy === CHEF.did });
  await file(chef, STEW, WEEKNIGHTS);
  await checkCollection("stew added", { name: WEEKNIGHTS, recipes: [PIE, STEW] });
  await openBox(chef, id);
  check("the tree says it is household only", await treeRow(chef, WEEKNIGHTS).getByRole("img", { name: "Household only" }).isVisible());
  await openEdit(chef, WEEKNIGHTS);
  check("so does the edit dialog, and nothing says draft", (await dialog(chef).getByText("Household only").isVisible()) && (await dialog(chef).getByText(/draft/i).count()) === 0);
  await shot(chef, "edit-owner");

  console.log("\n== sous renames it, takes one off, adds one, and reorders ==");
  await openBox(sous, id);
  await openEdit(sous, WEEKNIGHTS);
  check("sous is not offered to publish it", (await dialog(sous).getByRole("button", { name: "Publish collection" }).count()) === 0);
  await shot(sous, "edit-member");
  await dialog(sous).getByLabel("Name", { exact: true }).fill(SUNDAYS);
  await save(sous).click();
  await treeRow(sous, SUNDAYS).waitFor();
  await checkCollection("renamed", { name: SUNDAYS, recipes: [PIE, STEW] });
  await openEdit(sous, SUNDAYS);
  await dialog(sous)
    .getByRole("button", { name: `Take ${PIE} off ${SUNDAYS}` })
    .click();
  await checkCollection("pie taken off", { name: SUNDAYS, recipes: [STEW] });
  await file(sous, RICE, SUNDAYS);
  await checkCollection("rice added", { name: SUNDAYS, recipes: [STEW, RICE], holds: (r) => r.items[1].addedBy === SOUS.did });
  await openBox(sous, id);
  await openEdit(sous, SUNDAYS);
  await dialog(sous)
    .getByRole("button", { name: `Move ${RICE} up` })
    .click();
  await until("the reorder", async () => (await entriesOf(id))[0].recipe_id === RICE);
  await checkCollection("reordered", { name: SUNDAYS, recipes: [RICE, STEW] });

  console.log("\n== both edit it at the same moment ==");
  // Both forms open on the same version before either saves.
  await openBox(chef, id);
  await openBox(sous, id);
  await openEdit(chef, SUNDAYS);
  await openEdit(sous, SUNDAYS);
  await dialog(chef).getByLabel("Name", { exact: true }).fill(FEASTS);
  await dialog(sous).getByLabel("Description").fill("For a crowd");
  await Promise.all([save(chef).click(), save(sous).click()]);
  await until("sous's description", async () => (await rowOf(id)).description === "For a crowd");
  await checkCollection("a rename and a description", { name: FEASTS, recipes: [RICE, STEW], holds: (r) => r.description === "For a crowd" });
  const [chefsTick, soussTick] = [await openPicker(chef, PIE, FEASTS), await openPicker(sous, STEW, FEASTS)];
  await Promise.all([tick(chefsTick), tick(soussTick)]);
  await until("both ticks", async () => {
    const filed = (await entriesOf(id)).map((entry) => entry.recipe_id);
    return filed.includes(PIE) && !filed.includes(STEW);
  });
  await checkCollection("one added, one taken off", { name: FEASTS, recipes: [RICE, PIE] });
  await openBox(chef, id);
  await openBox(sous, id);
  for (const [who, page] of [
    ["chef", chef],
    ["sous", sous],
  ]) {
    const main = page.locator("body");
    const shown = (await treeRow(page, FEASTS).isVisible()) && (await main.getByText(PIE).count()) > 0 && (await main.getByText(RICE).count()) > 0;
    check(`${who} sees both edits`, shown);
  }
  check("the host holds one record for it", (await recordsIn(home, COLLECTION, CHEF)).size === 1);

  console.log("\n== a collection from before the household had an account ==");
  // As a household's rows stood before M4: neither the collection nor its recipe was ever written.
  await db.query("insert into recipe (id, origin, visibility, name) values ($1, 'local', 'draft', $1)", [OLD]);
  await db.query("insert into recipe_ingredient (recipe_id, ordinal, text) values ($1, 0, 'flour')", [OLD]);
  await db.query("insert into recipe_instruction (recipe_id, ordinal, text) values ($1, 0, 'Bake.')", [OLD]);
  await db.query("insert into household_recipe (household_id, recipe_id, added_by_did) values ($1, $2, $3)", [home.id, OLD, CHEF.did]);
  await db.query("insert into recipe_collection (id, household_id, name, position, created_by_did) values ($1, $2, $1, 1, $3)", [OLD, home.id, CHEF.did]);
  await db.query("insert into recipe_collection_entry (collection_id, household_id, recipe_id, position, added_by_did) values ($1, $2, $1, 0, $3)", [OLD, home.id, CHEF.did]);
  await openBox(chef, OLD);
  check("the tree says it is a draft", await treeRow(chef, OLD).getByRole("img", { name: "Draft — only in Buttery" }).isVisible());
  await openEdit(chef, OLD);
  await dialog(chef).getByLabel("Description").fill("Kept");
  await save(chef).click();
  await until("the draft's write", async () => (await rowOf(OLD)).publish_state === "synced");
  const [oldEntry] = await entriesOf(OLD);
  check(
    "an edit writes it",
    same(
      (await recordsIn(home, COLLECTION, CHEF)).get(OLD)?.items.map((item) => item.savedRecipe),
      [oldEntry.rkey],
    ) && Boolean(oldEntry.rkey),
    oldEntry,
  );
  const oldRecipe = await until("its recipe's write", async () => (await recordsIn(home, SAVED_RECIPE, CHEF)).get(oldEntry.rkey));
  check("and the recipe it refers to", oldRecipe.recipe?.name === OLD, oldRecipe);

  console.log("\n== chef publishes the recipe, then the collection ==");
  const beforePublish = JSON.stringify((await recordsIn(home, COLLECTION, CHEF)).get(OLD));
  await chef.goto(`${APP}/household/recipes/${OLD}`, { waitUntil: "networkidle" });
  await chef.getByRole("button", { name: /Make public/ }).click();
  await dialog(chef).getByRole("button", { name: "Make public" }).click();
  const live = await until("the recipe's publish", () => one("select uri from recipe where id = $1 and uri is not null", [OLD]));
  await openBox(chef, OLD);
  await openEdit(chef, OLD);
  await dialog(chef).getByRole("button", { name: "Publish collection" }).click();
  await dialog(chef).last().getByRole("button", { name: "Publish collection" }).click();
  const { uri } = await until("the collection's publish", async () => {
    const row = await rowOf(OLD);
    return row.uri && row;
  });
  const [, , repo, collection, rkey] = uri.split("/");
  const onPds = await xrpc(PDS, "com.atproto.repo.getRecord", { params: { repo, collection, rkey } });
  check("chef's own repo has a public copy", repo === CHEF.did && collection === "exchange.recipe.collection" && onPds.body.value?.recipes?.[0]?.uri === live.uri, onPds);
  check("the household's record did not change", JSON.stringify((await recordsIn(home, COLLECTION, CHEF)).get(OLD)) === beforePublish);
  await openBox(sous, OLD);
  check("the tree says it is public", await treeRow(sous, OLD).getByRole("img", { name: "Public" }).isVisible());
  await openEdit(sous, OLD);
  check("sous cannot delete it now", (await dialog(sous).getByRole("button", { name: "Delete collection" }).count()) === 0);
  await shot(sous, "published-member");

  console.log("\n== a change while the account needs reconnecting ==");
  await db.query("delete from atproto_oauth_session where key = $1", [home.group_did]);
  await file(chef, STEW, FEASTS);
  await chef.getByText("Saved in Buttery, but not to your household’s account yet.").waitFor();
  check("the change is saved, and owed", (await entriesOf(id)).length === 3 && (await rowOf(id)).publish_state === "stale", await rowOf(id));
  await openBox(chef, id);
  check("the tree says so", await treeRow(chef, FEASTS).getByRole("img", { name: "Not yet saved to household" }).isVisible());
  await openEdit(chef, FEASTS);
  check("so does the edit dialog", await dialog(chef).getByText("Not yet saved to household").isVisible());
  await shot(chef, "held-back");
  await chef.goto(`${APP}/settings/household`, { waitUntil: "networkidle" });
  await chef.getByRole("button", { name: "Reconnect household account" }).click();
  await checkCollection("after reconnecting", { name: FEASTS, recipes: [RICE, PIE, STEW] });

  console.log("\n== chef takes a recipe out of the box ==");
  await chef.goto(`${APP}/household/recipes/${PIE}`, { waitUntil: "networkidle" });
  await chef.getByRole("button", { name: "Remove", exact: true }).click();
  await dialog(chef).getByRole("button", { name: "Remove", exact: true }).click();
  await checkCollection("it left the collection too", { name: FEASTS, recipes: [RICE, STEW] });

  console.log("\n== sous deletes the collection ==");
  const recipesBefore = await savedRecipes();
  await openBox(sous, id);
  await openEdit(sous, FEASTS);
  await dialog(sous).getByRole("button", { name: "Delete collection" }).click();
  await dialog(sous).last().getByRole("button", { name: "Delete collection" }).click();
  await until("the row to go", async () => !(await rowOf(id)));
  await until("the delete", async () => !(await one("select 1 from household_space_pending_delete where household_id = $1", [home.id])));
  const left = await recordsIn(home, COLLECTION, CHEF);
  check("its record is gone from the host, and the other is not", !left.has(id) && left.has(OLD), [...left.keys()]);
  check("no recipe went with it", same(await savedRecipes(), recipesBefore));

  console.log("\n== sous leaves ==");
  await sous.goto(`${APP}/settings/household`, { waitUntil: "networkidle" });
  await sous.getByRole("button", { name: "Leave household" }).click();
  await dialog(sous).getByRole("button", { name: "Leave", exact: true }).click();
  await until("sous to go", () => one("select 1 from household_member where household_id = $1 and did = $2 and deleted_at is not null", [home.id, SOUS.did]));
  check("everything sous added stays", same(await savedRecipes(), recipesBefore) && (await recordsIn(home, COLLECTION, CHEF)).has(OLD));

  console.log("\n== clean up ==");
  await xrpc(PDS, "com.atproto.repo.deleteRecord", { token: CHEF.jwt, body: { repo, collection, rkey } });
  await xrpc(PDS, "com.atproto.repo.deleteRecord", { token: CHEF.jwt, body: { repo: CHEF.did, collection: "exchange.recipe.recipe", rkey: live.uri.split("/").at(-1) } });
  await chef.goto(`${APP}/settings/household`, { waitUntil: "networkidle" });
  await chef.getByRole("button", { name: "Delete household" }).click();
  await dialog(chef).getByRole("button", { name: "Delete household" }).click();
  await until("the household to go", async () => (await householdNamed(NAME)).deleted_at);
  await db.query("delete from household where id = $1", [home.id]);
  await db.query("delete from recipe where id = any($1)", [[PIE, STEW, RICE, OLD]]);
});
