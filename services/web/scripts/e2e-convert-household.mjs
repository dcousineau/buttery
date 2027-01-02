/* global console */
// End-to-end check of "Convert to group" in household settings: a household as it
// stood before groups is put into Postgres, its owner converts it in a browser, and
// Postgres, the group host and the app are asked what they hold. LOCAL STACK ONLY.
//
//   node services/web/scripts/e2e-convert-household.mjs [--shots=<dir>]
//
// Re-runnable: it deletes its rows at the end; its group stays on the local host.
import { APP, CHEF, HOST, SOUS, act, check, db, householdNamed, one, recordsIn, run, same, section, shot, signIn, until, xrpc } from "./e2e-household-lib.mjs";
import { COLL, COLLECTION, HH, NAME, RECIPES, SAVED_RECIPE, membersOnHost, open, seed, stamp, states, unseed } from "./e2e-old-household.mjs";

const HANDLE = `e2e-converted-${stamp}`;
const sessionOf = (key, to) => db.query("update atproto_oauth_session set key = $2 where key = $1", [key, to]);

async function settings(page, person) {
  await open(page, person);
  await page.goto(`${APP}/settings/household`, { waitUntil: "networkidle" });
  return section(page, "Household account");
}

await run(async () => {
  const chef = await signIn(CHEF);
  const sous = await signIn(SOUS);
  await seed();

  console.log("\n== an old household, in settings ==");
  const forSous = await settings(sous, SOUS);
  check("a member is told an owner can convert it", await forSous.getByText("Ask an owner to convert this household").isVisible());
  check("…and has no button for it", (await forSous.getByRole("button", { name: "Convert to group" }).count()) === 0);
  await shot(sous, "convert-member");
  const account = await settings(chef, CHEF);
  await account.getByText("Available", { exact: true }).waitFor();
  const suggested = await account.getByLabel("Groups handle").inputValue();
  check("the owner is offered a handle made from its name", suggested === `e2e-old-kitchen-${stamp}`, suggested);
  await shot(chef, "convert-offer");

  console.log("\n== chef converts it, while sous has no session ==");
  await account.getByLabel("Groups handle").fill(HANDLE);
  await account.getByText("Available", { exact: true }).waitFor();
  await sessionOf(SOUS.did, `aside:${SOUS.did}`);
  try {
    await act(account.getByRole("button", { name: "Convert to group" }), account.getByText("Your household is a group now."));
  } finally {
    await sessionOf(`aside:${SOUS.did}`, SOUS.did);
  }
  await account.getByText("Connected", { exact: true }).waitFor();
  check("settings show it connected, under that handle", await account.getByText(`@${HANDLE}.household.test`).isVisible());
  check("…and say sous is not in the group yet", await account.getByText(`Not in the group yet: ${SOUS.handle}`).isVisible());
  await shot(chef, "convert-done");

  const home = await householdNamed(NAME);
  check("Postgres has its group, through chef", home.state === "active" && home.authorized_by_did === CHEF.did, home);
  const named = await xrpc(HOST, "com.atproto.identity.resolveHandle", { params: { handle: `${HANDLE}.household.test` } });
  check("the host has the group under that handle", named.body.did === home.group_did, named);
  check("only chef is in the group", same(await membersOnHost(home), { [CHEF.did]: ["admin", "member"] }), await membersOnHost(home));

  console.log("\n== its drafts become household recipes ==");
  await until("everything to be written", async () => (await states()).every((state) => state === "synced"));
  check("Postgres has all four written", (await states()).length === 4, await states());
  check("the host holds three recipes", (await recordsIn(home, SAVED_RECIPE, CHEF)).size === RECIPES.length);
  check("…and the collection", (await recordsIn(home, COLLECTION, CHEF)).get(COLL)?.items.length === 2);
  await open(chef, CHEF);
  check("the app shows no draft any more", (await chef.getByRole("img", { name: "Draft — only in Buttery" }).count()) === 0);

  console.log("\n== sous joins from settings, with a session again ==");
  const forSousNow = await settings(sous, SOUS);
  check("opening the household put sous in no group", !(await membersOnHost(home))[SOUS.did]);
  await forSousNow.getByRole("button", { name: "Join household group" }).click();
  const roles = await until("sous to be in the group", async () => (await membersOnHost(home))[SOUS.did]);
  check("sous joined the group from settings", same(roles, ["member"]), roles);
  check("sous can read the household space", (await recordsIn(home, SAVED_RECIPE, SOUS)).size === RECIPES.length);

  console.log("\n== clean up ==");
  await chef.goto(`${APP}/settings/household`, { waitUntil: "networkidle" });
  await chef.getByRole("button", { name: "Delete household" }).click();
  await chef.getByRole("dialog").getByRole("button", { name: "Delete household" }).click();
  await until("the household to go", async () => (await one("select deleted_at from household where id = $1", [HH])).deleted_at);
  await unseed();
});
