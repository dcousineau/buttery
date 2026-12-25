/* global console, fetch, Buffer */
// End-to-end check of the recipe box in the household space: two people use the box
// in the real app, and after each step Postgres and the group host are both asked
// what they hold. LOCAL STACK ONLY.
//
//   node services/web/scripts/e2e-recipe-box.mjs [--shots=<dir>]
//
// Re-runnable: every run makes its own household and recipes, and deletes them at
// the end. As with e2e-households.mjs, its group stays behind on the local host.
import { APP, CHEF, PDS, SOUS, act, askHost, check, db, householdNamed, one, run, shot, signIn, spaceOf, xrpc } from "./e2e-household-lib.mjs";

const SAVED_RECIPE = "recipes.buttery.savedRecipe";
const RECIPE = "exchange.recipe.recipe";
const stamp = Date.now().toString(36);
const NAME = `E2E recipe box ${stamp}`;
const PIE = `E2E public pie ${stamp}`;
const TOAST = `E2E gran toast ${stamp}`;
const BETTER_TOAST = `E2E better toast ${stamp}`;
const SOUP = `E2E sous soup ${stamp}`;
const DRAFT = `E2E old draft ${stamp}`;
const NOTE = `Less salt next time ${stamp}`;
/** The first bytes of a 1×1 PNG are all the app and the host look at. */
const PHOTO = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

let home;
const asKept = (recipeId) => one("select publish_state, rkey, record_cid, favorite from household_recipe where household_id = $1 and recipe_id = $2", [home.id, recipeId]);
const recipeNamed = (name) => one("select id, uri, cid, visibility from recipe where name = $1", [name]);

/** The savedRecipe records in the household space, by key, read as `person`. */
async function inSpace(person) {
  const { status, body } = await askHost(person, "org.atgrp.internal.listSpaceRecords", { ...spaceOf(home), collection: SAVED_RECIPE });
  if (status !== 200) throw new Error(`the host refused to list the space: ${JSON.stringify(body)}`);
  return new Map(body.records.filter((r) => r.collection === SAVED_RECIPE || r.uri?.includes(SAVED_RECIPE)).map((r) => [r.rkey ?? r.uri.split("/").at(-1), r.value ?? r.record]));
}

/** Check a box row is written, and that both people read the same record from the host. */
async function checkRecord(label, recipeId, holds) {
  const row = await asKept(recipeId);
  check(`${label}: Postgres says it is written`, row?.publish_state === "synced" && Boolean(row.record_cid), row);
  const [chefs, souss] = [await inSpace(CHEF), await inSpace(SOUS).catch(() => null)];
  const record = chefs.get(row?.rkey);
  check(`${label}: the record in the space agrees`, record !== undefined && holds(record), record ?? [...chefs.keys()]);
  return { row, record, sousReadsIt: souss?.has(row?.rkey) ?? false };
}

async function until(label, holds) {
  for (let i = 0; i < 60; i++) {
    const found = await holds();
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`gave up waiting for ${label}`);
}

const openRecipe = (page, id) => page.goto(`${APP}/household/recipes/${id}`, { waitUntil: "networkidle" });
const title = (page, name) => page.getByRole("heading", { level: 1, name });
const favourite = (page) => page.getByRole("button", { name: /^Favorite/ });

await run(async () => {
  console.log(`\n== chef makes "${NAME}" ==`);
  const chef = await signIn(CHEF);
  if (chef.url().endsWith("/onboarding")) {
    await chef.getByRole("button", { name: "Create a household" }).first().click();
    await chef.getByLabel("Household name").fill(NAME);
    await chef.locator("form").getByRole("button", { name: "Create a household" }).click();
    await chef.waitForURL(`${APP}/household`);
  } else {
    if (chef.url().endsWith("/households/switch")) {
      await chef.locator("main button").first().click();
      await chef.waitForURL(`${APP}/household`);
    }
    await chef.goto(`${APP}/households`, { waitUntil: "networkidle" });
    await chef.getByRole("button", { name: "create another" }).click();
    await chef.getByLabel("New household name").fill(NAME);
    await act(chef.getByRole("button", { name: "Create another" }), title(chef, NAME));
  }
  home = await householdNamed(NAME);
  check("it has a group", home?.state === "active", home);

  console.log("\n== chef saves a public recipe ==");
  // Stands in for one the sweep found: a publisher in neither household, so that
  // nothing imports it by itself or holds it in the box.
  const pie = `e2e-pie-${stamp}`;
  const pieUri = `at://did:plc:ewvi7nxzyoun6zhxrhs64oiz/${RECIPE}/${pie}`;
  const pieCid = "bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm";
  await db.query("insert into recipe (id, origin, visibility, name, did, rkey, uri, cid) values ($1, 'sync', 'public', $2, 'did:plc:ewvi7nxzyoun6zhxrhs64oiz', $1, $3, $4)", [
    pie,
    PIE,
    pieUri,
    pieCid,
  ]);
  await openRecipe(chef, pie);
  await act(chef.getByRole("button", { name: "Save to my box" }).first(), favourite(chef));
  const saved = await checkRecord("saved", pie, (r) => r.source?.uri === pieUri && r.source.cid === pieCid && !r.recipe && r.addedBy === CHEF.did);
  check("sous, not in the household, cannot read it", !saved.sousReadsIt);

  console.log("\n== chef makes a household recipe ==");
  await chef.goto(`${APP}/household/recipes/new`, { waitUntil: "networkidle" });
  await chef.locator("#f-name").fill(TOAST);
  await chef.locator('input[type="file"]').setInputFiles({ name: "toast.png", mimeType: "image/png", buffer: PHOTO });
  await chef.getByTitle("Uploaded").waitFor();
  const lists = chef.locator("textarea:not(#f-text)");
  await lists.nth(0).fill("2 slices bread\nbutter");
  await lists.nth(1).fill("Toast the bread.\n\nButter it.");
  await chef.locator("#f-attr").selectOption("person");
  await chef.getByPlaceholder("Deb Perelman").fill("Gran");
  await shot(chef, "create");
  check("nothing on the form offers a draft", (await chef.getByRole("button", { name: /draft/i }).count()) === 0);
  await chef.getByRole("button", { name: `Save to ${NAME}` }).click();
  await chef.waitForURL((url) => /\/household\/recipes\/[^/]+$/.test(url.pathname) && !url.pathname.endsWith("/new"));
  await title(chef, TOAST).waitFor();
  const toast = await recipeNamed(TOAST);
  const made = await checkRecord("made", toast.id, (r) => r.recipe?.name === TOAST && r.recipe.ingredients.length === 2 && r.recipe.attribution?.name === "Gran" && !r.source);
  const blob = made.record?.recipe?.embed?.images?.[0]?.image;
  check("the record refers to its photo as a blob in the group's repo", blob?.mimeType === "image/png" && blob.size === PHOTO.length, blob);
  check("it has no public record", toast.uri === null && toast.visibility !== "public", toast);
  await shot(chef, "household-recipe");

  console.log("\n== chef edits it, writes a note, and favourites it ==");
  await chef
    .getByRole("link", { name: "Edit" })
    .or(chef.getByRole("button", { name: "Edit" }))
    .first()
    .click();
  await chef.getByRole("heading", { level: 1, name: "Edit recipe" }).waitFor();
  await chef.locator("#f-name").fill(BETTER_TOAST);
  await shot(chef, "edit");
  await act(chef.getByRole("button", { name: "Save changes" }), title(chef, BETTER_TOAST));
  const edited = await checkRecord("edited", toast.id, (r) => r.recipe?.name === BETTER_TOAST && r.recipe.embed?.images?.length === 1 && r.recipe.ingredients.length === 2);
  check("under the same key", edited.row.rkey === made.row.rkey, edited.row);
  await act(favourite(chef), chef.getByRole("button", { name: "Favorited" }));
  const note = chef.getByRole("textbox", { name: /note/i });
  await note.fill(NOTE);
  await note.blur();
  await chef.getByText("· Saved").waitFor();
  await until("the note's write", async () => (await asKept(toast.id)).publish_state === "synced");
  await checkRecord("noted and favourited", toast.id, (r) => r.note === NOTE && r.favorite === true && r.recipe?.name === BETTER_TOAST);

  console.log("\n== sous joins, and sees them ==");
  await chef.goto(`${APP}/households`, { waitUntil: "networkidle" });
  await chef.getByRole("radio", { name: /Shareable link/ }).check({ force: true });
  await chef.getByRole("button", { name: "Create invite" }).click();
  await chef.getByText("Invite link", { exact: true }).waitFor();
  const link = await chef.locator("input[readonly]").inputValue();
  const sous = await signIn(SOUS);
  await sous.goto(link, { waitUntil: "networkidle" });
  await sous.getByRole("button", { name: "Accept invite" }).click();
  await sous.waitForURL(`${APP}/household`);
  await sous.goto(`${APP}/household/recipes`, { waitUntil: "networkidle" });
  check("sous finds both in the box", (await sous.getByText(PIE).count()) > 0 && (await sous.getByText(BETTER_TOAST).count()) > 0);
  await openRecipe(sous, toast.id);
  check("with chef's note", (await sous.getByRole("textbox", { name: /note/i }).inputValue()) === NOTE);
  check("and favourite", await sous.getByRole("button", { name: "Favorited" }).isVisible());
  check("sous reads the same records from the host", (await inSpace(SOUS)).get(made.row.rkey)?.note === NOTE);
  await act(sous.getByRole("button", { name: "Favorited" }), sous.getByRole("button", { name: "Favorite", exact: true }));
  await checkRecord("sous takes the favourite off", toast.id, (r) => r.favorite === false && r.note === NOTE);

  console.log("\n== a recipe sous publishes elsewhere comes in with the sweep ==");
  const put = await xrpc(PDS, "com.atproto.repo.createRecord", {
    token: SOUS.jwt,
    body: {
      repo: SOUS.did,
      collection: RECIPE,
      record: {
        $type: RECIPE,
        name: SOUP,
        text: "Hot.",
        ingredients: ["water"],
        instructions: ["Boil."],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    },
  });
  check("sous published it to their own repo", put.status === 200, put);
  await fetch("http://127.0.0.1:3002/jobs/atproto-sync", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  const soup = await until("the sweep", async () => {
    const found = await recipeNamed(SOUP);
    return found && (await asKept(found.id)) ? found : null;
  });
  const swept = await asKept(soup.id);
  check("the sweep left it owing a write, with its key", swept.publish_state === "stale" && Boolean(swept.rkey), swept);
  await sous.goto(`${APP}/household/recipes`, { waitUntil: "networkidle" });
  await until("the catch-up", async () => (await asKept(soup.id)).publish_state === "synced");
  await checkRecord("after the box is next opened", soup.id, (r) => r.source?.uri === put.body.uri && r.source.cid === put.body.cid);

  console.log("\n== chef publishes the household recipe ==");
  await openRecipe(chef, toast.id);
  await chef.getByRole("button", { name: "Make public" }).click();
  await chef.getByRole("dialog").getByRole("button", { name: "Make public" }).click();
  const live = await until("the publish", async () => {
    const found = await recipeNamed(BETTER_TOAST);
    return found.uri ? found : null;
  });
  await until("its write", async () => (await asKept(toast.id)).publish_state === "synced");
  const published = await checkRecord("published", toast.id, (r) => r.source?.uri === live.uri && r.source.cid === live.cid && !r.recipe && r.note === NOTE);
  check("under the same key", published.row.rkey === made.row.rkey, published.row);
  const [, , repo, collection, rkey] = live.uri.split("/");
  const onPds = await xrpc(PDS, "com.atproto.repo.getRecord", { params: { repo, collection, rkey } });
  check("chef's own repo has the recipe", repo === CHEF.did && onPds.body.value?.name === BETTER_TOAST && onPds.body.cid === live.cid, onPds);
  check("with its photo", onPds.body.value?.embed?.images?.length === 1, onPds.body.value?.embed);
  const shown = await one("select blob_cid from recipe_image where recipe_id = $1", [toast.id]);
  check("which is the photo the app now shows", Boolean(shown?.blob_cid) && shown.blob_cid === onPds.body.value?.embed?.images?.[0]?.image?.ref?.$link, shown);
  check("and without the household's note", !JSON.stringify(onPds.body).includes(NOTE), onPds.body);
  await chef.reload({ waitUntil: "networkidle" });
  check(
    "the page no longer offers to publish or edit it",
    (await chef.getByRole("button", { name: "Make public" }).count()) + (await chef.getByText("Edit", { exact: true }).count()) === 0,
  );
  await shot(chef, "published");

  console.log("\n== a draft from before the household had an account ==");
  const draft = `e2e-draft-${stamp}`;
  await db.query("insert into recipe (id, origin, visibility, name) values ($1, 'local', 'draft', $2)", [draft, DRAFT]);
  await db.query("insert into recipe_ingredient (recipe_id, ordinal, text) values ($1, 0, 'flour')", [draft]);
  await db.query("insert into recipe_instruction (recipe_id, ordinal, text) values ($1, 0, 'Bake.')", [draft]);
  await db.query("insert into household_recipe (household_id, recipe_id, added_by_did) values ($1, $2, $3)", [home.id, draft, CHEF.did]);
  await openRecipe(chef, draft);
  await act(chef.getByRole("button", { name: /Save to household/ }), chef.getByRole("button", { name: /Household only/ }));
  await checkRecord("saved to the household", draft, (r) => r.recipe?.name === DRAFT);

  console.log("\n== a change while the account needs reconnecting ==");
  await db.query("delete from atproto_oauth_session where key = $1", [home.group_did]);
  await act(favourite(chef), chef.getByText("Saved in Buttery, but not to your household’s account yet."));
  await shot(chef, "held-back");
  const held = await asKept(draft);
  check("the change is saved, and owed", held.favorite === true && held.publish_state === "stale", held);
  check("the household needs reconnecting", (await householdNamed(NAME)).state === "needs_reauth");
  await chef.goto(`${APP}/households`, { waitUntil: "networkidle" });
  await chef.getByRole("button", { name: "Reconnect household account" }).click();
  await until("the owed write", async () => (await asKept(draft)).publish_state === "synced");
  await checkRecord("after reconnecting", draft, (r) => r.favorite === true);

  console.log("\n== chef takes the public recipe out of the box ==");
  await openRecipe(chef, pie);
  await chef.getByRole("button", { name: "Remove", exact: true }).click();
  await chef.getByRole("dialog").getByRole("button", { name: "Remove", exact: true }).click();
  await until("the row to go", async () => !(await asKept(pie)));
  await until("the delete", async () => !(await one("select 1 from household_space_pending_delete where household_id = $1", [home.id])));
  const left = await inSpace(CHEF);
  check("its record is gone from the space, and the others are not", !left.has(saved.row.rkey) && left.has(made.row.rkey), [...left.keys()]);
  check("the public recipe itself stays", (await recipeNamed(PIE))?.id === pie);

  console.log("\n== clean up ==");
  await chef.goto(`${APP}/households`, { waitUntil: "networkidle" });
  await chef.getByRole("button", { name: "Delete household" }).click();
  await chef.getByRole("dialog").getByRole("button", { name: "Delete household" }).click();
  await until("the household to go", async () => (await householdNamed(NAME)).deleted_at);
  for (const [person, uri] of [
    [CHEF, live.uri],
    [SOUS, put.body.uri],
  ]) {
    await xrpc(PDS, "com.atproto.repo.deleteRecord", { token: person.jwt, body: { repo: person.did, collection: RECIPE, rkey: uri.split("/").at(-1) } });
  }
  // Deleting a household in the app keeps its rows, and those hold on to the recipes.
  await db.query("delete from household where id = $1", [home.id]);
  await db.query("delete from recipe where id = any($1)", [[pie, toast.id, soup.id, draft]]);
});
