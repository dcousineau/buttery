/* global console, fetch, URL */
// End-to-end check of household setup and membership: drives the real app in a
// browser against the running local stack, and asks the group host itself (not the
// app) whether it agrees after each step. LOCAL STACK ONLY.
//
//   node services/web/scripts/e2e-households.mjs [--shots=<dir>]
//
// Re-runnable: it makes new households with fresh names and deletes them in the app
// at the end. Each run leaves its groups behind on the local group host, because
// deleting a household does not delete its group.
import { requestLocalLock } from "@atproto/oauth-client";
import { NodeOAuthClient } from "@atproto/oauth-client-node";
import {
  APP,
  CHEF,
  HOST,
  PDS,
  SOUS,
  act,
  askHost,
  browser,
  check,
  db,
  householdNamed,
  one,
  passPds,
  run,
  same,
  section,
  shot,
  signIn,
  spaceOf,
  xrpc,
} from "./e2e-household-lib.mjs";

const PLC = "http://localhost:2582";
const CALLBACK = `${APP}/api/auth/atproto/callback`;
/** What Buttery asked people for before households had accounts. */
const OLD_SCOPE = "atproto repo:exchange.recipe.recipe repo:exchange.recipe.collection blob:image/*";

const stamp = Date.now().toString(36);
const NAME = `E2E kitchen ${stamp}`;
const RENAMED = `E2E lake house ${stamp}`;
const SECOND = `E2E second ${stamp}`;
/** Picked by hand, and not what the name would give. */
const [HANDLE, SECOND_HANDLE] = [`e2e-chosen-${stamp}`, `e2e-other-${stamp}`];
const DOMAIN = ".household.test";

/** Whose handle this is, as the host says, or null. */
const handleHolder = async (label) => (await xrpc(HOST, "com.atproto.identity.resolveHandle", { params: { handle: `${label}${DOMAIN}` } })).body.did ?? null;
/** The form follows the name, then the person takes the handle over. */
async function pickHandle(page, nameLabel, suffix) {
  const handle = page.getByLabel("Groups handle");
  await page.getByText("Available", { exact: true }).waitFor();
  check("the form suggests a handle from the name", (await handle.inputValue()) === `e2e-kitchen-${stamp}`, await handle.inputValue());
  check("…and shows it in full", await page.getByText(`@e2e-kitchen-${stamp}${DOMAIN}`, { exact: true }).isVisible());
  await handle.fill("a_b");
  await page.getByRole("status").filter({ hasText: "Not allowed" }).waitFor();
  check("a handle the host would refuse is called out", (await handle.getAttribute("aria-invalid")) === "true");
  await handle.fill(HANDLE);
  await page.getByLabel(nameLabel).fill(`${NAME} x`);
  await page.getByLabel(nameLabel).fill(NAME);
  await page.getByText("Available", { exact: true }).waitFor();
  check("a handle typed by hand is not overwritten from the name", (await handle.inputValue()) === HANDLE, await handle.inputValue());
  await shot(page, suffix);
}

/** { chef: "admin,member", … } as the host lists them. */
async function hostRoles(group) {
  const { body } = await askHost(CHEF, "org.atgrp.internal.listMembers", { group });
  const roles = (person) => {
    const found = body.members?.find((m) => m.actor.did === person.did);
    return found
      ? found.roles
          .map((r) => r.role)
          .toSorted()
          .join(",")
      : null;
  };
  return { chef: roles(CHEF), sous: roles(SOUS) };
}
async function appRoles(householdId) {
  const { rows } = await db.query("select did, role from household_member where household_id = $1 and deleted_at is null", [householdId]);
  const role = (person) => rows.find((r) => r.did === person.did)?.role ?? null;
  return { chef: role(CHEF), sous: role(SOUS) };
}
async function checkRoles(label, household, chef, sous) {
  const asHost = (role) => role && { owner: "admin,member", member: "member" }[role];
  const [app, host] = [await appRoles(household.id), await hostRoles(household.group_did)];
  check(`${label}: Postgres`, same(app, { chef, sous }), app);
  check(`${label}: group host`, same(host, { chef: asHost(chef), sous: asHost(sous) }), host);
}

const openHousehold = (page) => page.goto(`${APP}/settings/household`, { waitUntil: "networkidle" });
/**
 * Wait for the app to move off a household's page, to one that has loaded. Not by
 * role: an open dialog hides the heading from the accessibility tree.
 */
const gone = (page, name) => page.locator("h1", { hasText: name }).waitFor({ state: "detached" });

/** Replace a person's stored grant with one that predates the group-host scopes. */
async function plantOldGrant(person) {
  const memory = () => {
    const kept = new Map();
    return { kept, get: (k) => kept.get(k), set: (k, v) => void kept.set(k, v), del: (k) => void kept.delete(k) };
  };
  const sessions = memory();
  const oauth = new NodeOAuthClient({
    // The app's own client, so the app can use the session.
    clientMetadata: await (await fetch(`${APP}/oauth-client-metadata.json`)).json(),
    handleResolver: PDS,
    plcDirectoryUrl: PLC,
    allowHttp: true,
    requestLock: requestLocalLock,
    stateStore: memory(),
    sessionStore: sessions,
  });
  const page = await (await browser.newContext()).newPage();
  // Playwright can't intercept a redirect, so the app sees this callback as well.
  // It doesn't know the state, so it refuses without spending the code (and logs
  // "Unknown authorization session").
  const callback = page.waitForRequest((request) => request.url().startsWith(CALLBACK));
  await page.goto((await oauth.authorize(person.handle, { scope: OLD_SCOPE })).toString());
  await passPds(page, person);
  await oauth.callback(new URL((await callback).url()).searchParams);
  await page.context().close();
  await db.query("update atproto_oauth_session set value = $2 where key = $1", [person.did, JSON.stringify(sessions.kept.get(person.did))]);
}

await run(async () => {
  console.log(`\n== create "${NAME}" ==`);
  const chef = await signIn(CHEF);
  if (chef.url().endsWith("/onboarding")) {
    await chef.getByRole("button", { name: "Create a household" }).first().click();
    await chef.getByLabel("Household name").fill(NAME);
    check("the create form says what a household account is", await chef.getByText("private but not encrypted").isVisible());
    await pickHandle(chef, "Household name", "create-onboarding");
    await chef.locator("form").getByRole("button", { name: "Create a household" }).click();
    await chef.waitForURL(`${APP}/household`);
  } else {
    if (chef.url().endsWith("/households/switch")) {
      await chef.locator("main button").first().click();
      await chef.waitForURL(`${APP}/household`);
    }
    await openHousehold(chef);
    await chef.getByRole("button", { name: "create another" }).click();
    await chef.getByLabel("New household name").fill(NAME);
    check("the create form says what a household account is", await chef.getByText("private but not encrypted").isVisible());
    await pickHandle(chef, "New household name", "create-dialog");
    await act(chef.getByRole("button", { name: "Create another" }), chef.getByRole("heading", { level: 1, name: NAME }));
  }
  const home = await householdNamed(NAME);
  check("Postgres has an active household_group row authorised by chef", home?.state === "active" && home.authorized_by_did === CHEF.did, home);
  const group = await askHost(CHEF, "org.atgrp.internal.getGroup", { group: home.group_did });
  check("the group exists on the host, named after the household", group.status === 200 && JSON.stringify(group.body).includes(NAME), group);
  check("the group has the handle chef picked", (await handleHolder(HANDLE)) === home.group_did, await handleHolder(HANDLE));
  const space = await askHost(CHEF, "org.atgrp.internal.listSpaceRecords", spaceOf(home));
  check("the household space exists and chef may read it", space.status === 200, space);
  const outsider = await askHost(SOUS, "org.atgrp.internal.listSpaceRecords", spaceOf(home));
  check("sous, not yet a member, may not", outsider.body.error === "NotAuthorized", outsider);
  await checkRoles("chef alone", home, "owner", null);

  console.log("\n== sous joins by link, with a grant that predates the new scopes ==");
  await openHousehold(chef);
  check("the settings page shows the account connected", await section(chef, "Household account").getByText("Connected", { exact: true }).isVisible());
  check("…and its handle", await section(chef, "Household account").getByText(`@${HANDLE}${DOMAIN}`).isVisible());
  const groups = section(chef, "Household account").getByRole("link", { name: "Atmosphere Groups (opens in a new tab)" });
  check("…with a link to Atmosphere Groups", (await groups.getAttribute("href")) === "https://atmospheregroups.org/" && (await groups.getAttribute("rel")) === "noreferrer");
  await shot(chef, "settings-active");
  await chef.getByRole("radio", { name: /Shareable link/ }).check({ force: true });
  await chef.getByRole("button", { name: "Create invite" }).click();
  await chef.getByText("Invite link", { exact: true }).waitFor();
  const link = await chef.locator("input[readonly]").inputValue();

  const sous = await signIn(SOUS);
  await plantOldGrant(SOUS);
  await sous.goto(link, { waitUntil: "networkidle" });
  await act(sous.getByRole("button", { name: "Accept invite" }), sous.getByRole("heading", { name: "Buttery needs new permissions" }));
  await shot(sous, "invite-reauth");
  await checkRoles("refused for the old grant", home, "owner", null);
  await sous.getByRole("button", { name: "Reconnect account" }).click();
  await passPds(sous, SOUS);
  await sous.waitForURL(link);
  check("reconnecting returns sous to the invite", sous.url() === link, sous.url());
  await sous.waitForLoadState("networkidle");
  await sous.getByRole("button", { name: "Accept invite" }).click();
  await sous.waitForURL(`${APP}/household`);
  await sous.waitForLoadState("networkidle");
  await checkRoles("sous joined", home, "owner", "member");
  const reader = await askHost(SOUS, "org.atgrp.internal.listSpaceRecords", spaceOf(home));
  check("sous may now read the household space", reader.status === 200, reader);
  await sous.goto(link, { waitUntil: "networkidle" });
  await sous.getByRole("button", { name: "Accept invite" }).click();
  await sous.waitForURL(`${APP}/household`);
  await sous.waitForLoadState("networkidle");
  const used = await one("select uses from household_invite where household_id = $1", [home.id]);
  check("accepting again is harmless and spends no second use", used.uses === 1, used);

  console.log("\n== promote, demote, rename ==");
  await openHousehold(chef);
  const makeOwner = (page) => page.getByRole("button", { name: "Make owner" });
  const makeMember = (page) => page.getByRole("button", { name: "Make member" });
  await act(makeOwner(chef), makeMember(chef));
  await checkRoles("promoted", home, "owner", "owner");
  await act(makeMember(chef), makeOwner(chef));
  await checkRoles("demoted", home, "owner", "member");
  await chef.getByRole("button", { name: "Rename" }).click();
  await chef.getByLabel("Household name", { exact: true }).fill(RENAMED);
  await act(chef.getByRole("button", { name: "Save" }), chef.getByRole("heading", { level: 1, name: RENAMED }));
  const renamed = await askHost(CHEF, "org.atgrp.internal.getGroup", { group: home.group_did });
  check("the group is renamed with the household", JSON.stringify(renamed.body).includes(RENAMED), renamed.body);

  console.log("\n== the authorising owner is demoted, then the next one leaves ==");
  await act(makeOwner(chef), makeMember(chef));
  await openHousehold(sous);
  await act(makeMember(sous), makeOwner(sous));
  await checkRoles("sous demoted chef", home, "member", "owner");
  let row = await householdNamed(RENAMED);
  check("sous took over the household account", row.state === "active" && row.authorized_by_did === SOUS.did, row);
  await act(makeOwner(sous), makeMember(sous));
  await checkRoles("sous promoted chef back", home, "owner", "owner");
  await sous.getByRole("button", { name: "Leave household" }).click();
  await sous.getByRole("dialog").getByRole("button", { name: "Leave", exact: true }).click();
  await gone(sous, RENAMED);
  await checkRoles("sous left", home, "owner", null);
  row = await householdNamed(RENAMED);
  check("the household needs reconnecting", row.state === "needs_reauth", row);

  await openHousehold(chef);
  const account = section(chef, "Household account");
  check("the settings page says so", await account.getByText("Needs reconnecting").isVisible());
  await shot(chef, "settings-needs-reauth");
  await act(account.getByRole("button", { name: "Reconnect household account" }), account.getByText("Connected", { exact: true }));
  row = await householdNamed(RENAMED);
  check("chef reconnected it", row.state === "active" && row.authorized_by_did === CHEF.did, row);
  await chef.getByRole("button", { name: "Leave household" }).click();
  await chef.getByRole("dialog").getByRole("button", { name: "Leave", exact: true }).click();
  await chef.getByText("Promote another owner or delete the household first.").waitFor();
  await checkRoles("the last owner cannot leave", home, "owner", null);

  console.log("\n== creating with a grant that predates the new scopes ==");
  const groupsOf = async () => JSON.stringify((await askHost(CHEF, "org.atgrp.internal.getActorGroups", { actor: CHEF.did })).body);
  const before = await groupsOf();
  await plantOldGrant(CHEF);
  await openHousehold(chef);
  await chef.getByRole("button", { name: "create another" }).click();
  await chef.getByLabel("New household name").fill(RENAMED);
  await chef.getByLabel("Groups handle").fill(HANDLE);
  await chef.getByRole("status").filter({ hasText: "Taken" }).waitFor();
  await chef.getByRole("button", { name: "Create another" }).click();
  check("a taken handle is refused in the form, with focus on it", await chef.getByLabel("Groups handle").evaluate((input) => input === input.ownerDocument.activeElement));
  await shot(chef, "create-taken");
  await chef.getByLabel("New household name").fill(SECOND);
  await chef.getByLabel("Groups handle").fill(SECOND_HANDLE);
  await act(chef.getByRole("button", { name: "Create another" }), chef.getByRole("heading", { name: "Buttery needs new permissions" }));
  check("nothing was made", (await groupsOf()) === before && !(await householdNamed(SECOND)));
  await chef.getByRole("button", { name: "Reconnect account" }).click();
  await passPds(chef, CHEF);
  await chef.waitForURL(/\/settings\/household\?create=/);
  await chef.waitForLoadState("networkidle");
  const kept = await chef.getByLabel("New household name").inputValue();
  check("reconnecting returns chef to the form, name kept", kept === SECOND, kept);
  const keptHandle = await chef.getByLabel("Groups handle").inputValue();
  check("…and handle kept", keptHandle === SECOND_HANDLE, keptHandle);
  await act(chef.getByRole("button", { name: "Create another" }), chef.getByRole("heading", { level: 1, name: SECOND }));
  const second = await householdNamed(SECOND);
  await checkRoles("the second household", second, "owner", null);
  check("its group has that handle", (await handleHolder(SECOND_HANDLE)) === second.group_did);

  console.log("\n== a name whose handle is taken ==");
  await openHousehold(chef);
  await chef.getByRole("button", { name: "create another" }).click();
  await chef.getByLabel("New household name").fill(HANDLE);
  await chef.getByRole("status").filter({ hasText: "was taken" }).waitFor();
  const near = await chef.getByLabel("Groups handle").inputValue();
  check("the form suggests a free one like it", near === `${HANDLE}-2`, near);
  await shot(chef, "create-suggestion-taken");

  console.log("\n== delete ==");
  for (const [name, household] of [
    [SECOND, second],
    [RENAMED, home],
  ]) {
    await db.query('update session set active_household_id = $1 where "userId" = (select id from "user" where did = $2)', [household.id, CHEF.did]);
    await openHousehold(chef);
    await chef.getByRole("button", { name: "Delete household" }).click();
    await chef.getByRole("dialog").getByRole("button", { name: "Delete household" }).click();
    await gone(chef, name);
    row = await householdNamed(name);
    const stored = await one("select 1 from atproto_oauth_session where key = $1", [household.group_did]);
    check(`"${String(name)}" is deleted and Buttery signed out of its group`, row.deleted_at !== null && row.state === "needs_reauth" && !stored, { row, stored });
  }
});
