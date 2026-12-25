/* global process, console, fetch, URL, URLSearchParams */
// End-to-end check of household setup and membership: drives the real app in a
// browser against the running local stack, and asks the group host itself (not the
// app) whether it agrees after each step. LOCAL STACK ONLY.
//
//   node services/web/scripts/e2e-households.mjs [--shots=<dir>]
//
// Re-runnable: it makes new households with fresh names and deletes them in the app
// at the end. Each run leaves its groups behind on the local group host, because
// deleting a household does not delete its group.
//
// The host is asked with service auth from the local test accounts' passwords, so a
// PASS does not depend on the OAuth sessions under test.
import { createRequire } from "node:module";
import { NodeOAuthClient } from "@atproto/oauth-client-node";
import { requestLocalLock } from "@atproto/oauth-client";
import pg from "pg";

const { chromium } = createRequire(import.meta.url)("playwright");
process.loadEnvFile(new URL("../.env", import.meta.url));

const APP = "http://127.0.0.1:3000";
const PDS = "http://localhost:2583";
const PLC = "http://localhost:2582";
const HOST = process.env.GROUP_HOST_URL ?? "http://localhost:2600";
const CALLBACK = `${APP}/api/auth/atproto/callback`;
/** What Buttery asked people for before households had accounts. */
const OLD_SCOPE = "atproto repo:exchange.recipe.recipe repo:exchange.recipe.collection blob:image/*";
const CHEF = { handle: "chef.test", password: "devpw-chef-000" };
const SOUS = { handle: "sous.test", password: "devpw-sous-000" };

const shots = process.argv.find((a) => a.startsWith("--shots="))?.slice("--shots=".length);
const stamp = Date.now().toString(36);
const NAME = `E2E kitchen ${stamp}`;
const RENAMED = `E2E lake house ${stamp}`;
const SECOND = `E2E second ${stamp}`;

const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const one = async (sql, args) => (await db.query(sql, args)).rows[0];

let failures = 0;
function check(label, ok, detail) {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${ok ? "" : `\n      got: ${JSON.stringify(detail)}`}`);
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// --- asking the host ------------------------------------------------------

const xrpc = async (base, nsid, { params, body, token } = {}) => {
  const res = await fetch(`${base}/xrpc/${nsid}${params ? `?${new URLSearchParams(params)}` : ""}`, {
    method: body ? "POST" : "GET",
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const hostDid = (await xrpc(HOST, "com.atproto.server.describeServer")).body.did;
for (const person of [CHEF, SOUS]) {
  const { body } = await xrpc(PDS, "com.atproto.server.createSession", { body: { identifier: person.handle, password: person.password } });
  Object.assign(person, { did: body.did, jwt: body.accessJwt });
}
async function askHost(person, nsid, params) {
  const { body } = await xrpc(PDS, "com.atproto.server.getServiceAuth", { params: { aud: hostDid, lxm: nsid }, token: person.jwt });
  return xrpc(HOST, nsid, { params, token: body.token });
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
const householdNamed = (name) => one("select h.id, h.deleted_at, g.* from household h left join household_group g on g.household_id = h.id where h.name = $1", [name]);

async function checkRoles(label, household, chef, sous) {
  const asHost = (role) => role && { owner: "admin,member", member: "member" }[role];
  const [app, host] = [await appRoles(household.id), await hostRoles(household.group_did)];
  check(`${label}: Postgres`, same(app, { chef, sous }), app);
  check(`${label}: group host`, same(host, { chef: asHost(chef), sous: asHost(sous) }), host);
}

// --- driving the app ------------------------------------------------------

const browser = await chromium.launch();

/** Type a local test password into the local PDS's own page, and consent. */
async function passPds(page, person) {
  await page.waitForURL((url) => url.href.startsWith(PDS));
  await page.locator('input[type="password"]').fill(person.password);
  await page.locator('input[type="password"]').press("Enter");
  await page
    .getByRole("button", { name: /authorize|accept|allow/i })
    .first()
    .click();
}
async function signIn(person) {
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${APP}/login`, { waitUntil: "networkidle" });
  await page.getByLabel("Internet Handle").fill(person.handle);
  await page.getByRole("button", { name: "Sign in with atproto" }).click();
  await passPds(page, person);
  await page.waitForURL(/\/(household|households\/switch|onboarding)$/);
  await page.waitForLoadState("networkidle");
  return page;
}
const openHousehold = (page) => page.goto(`${APP}/households`, { waitUntil: "networkidle" });
const section = (page, title) => page.locator('[data-slot="card"]').filter({ has: page.getByRole("heading", { name: title }) });
const shot = (page, name) => shots && page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });

/** Click, and wait for the page to say so. */
async function act(button, settled) {
  await button.click();
  await settled.waitFor({ timeout: 20_000 });
}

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

try {
  console.log(`\n== create "${NAME}" ==`);
  const chef = await signIn(CHEF);
  if (chef.url().endsWith("/onboarding")) {
    await chef.getByRole("button", { name: "Create a household" }).first().click();
    await chef.getByLabel("Household name").fill(NAME);
    check("the create form says what a household account is", await chef.getByText("private but not encrypted").isVisible());
    await shot(chef, "create-onboarding");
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
    await shot(chef, "create-dialog");
    await act(chef.getByRole("button", { name: "Create another" }), chef.getByRole("heading", { level: 1, name: NAME }));
  }
  const home = await householdNamed(NAME);
  check("Postgres has an active household_group row authorised by chef", home?.state === "active" && home.authorized_by_did === CHEF.did, home);
  const group = await askHost(CHEF, "org.atgrp.internal.getGroup", { group: home.group_did });
  check("the group exists on the host, named after the household", group.status === 200 && JSON.stringify(group.body).includes(NAME), group);
  const spaceOf = (h) => ({ group: h.group_did, space: `at:space/${h.group_did}/recipes.buttery.household/self` });
  const space = await askHost(CHEF, "org.atgrp.internal.listSpaceRecords", spaceOf(home));
  check("the household space exists and chef may read it", space.status === 200, space);
  const outsider = await askHost(SOUS, "org.atgrp.internal.listSpaceRecords", spaceOf(home));
  check("sous, not yet a member, may not", outsider.body.error === "NotAuthorized", outsider);
  await checkRoles("chef alone", home, "owner", null);

  console.log("\n== sous joins by link, with a grant that predates the new scopes ==");
  await openHousehold(chef);
  check("the settings page shows the account connected", await section(chef, "Household account").getByText("Connected", { exact: true }).isVisible());
  check("…and its handle", await section(chef, "Household account").getByText(`@${home.id.toLowerCase()}.household.test`).isVisible());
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
  await chef.getByLabel("New household name").fill(SECOND);
  await act(chef.getByRole("button", { name: "Create another" }), chef.getByRole("heading", { name: "Buttery needs new permissions" }));
  check("nothing was made", (await groupsOf()) === before && !(await householdNamed(SECOND)));
  await chef.getByRole("button", { name: "Reconnect account" }).click();
  await passPds(chef, CHEF);
  await chef.waitForURL(/\/households\?create=/);
  await chef.waitForLoadState("networkidle");
  const kept = await chef.getByLabel("New household name").inputValue();
  check("reconnecting returns chef to the form, name kept", kept === SECOND, kept);
  await act(chef.getByRole("button", { name: "Create another" }), chef.getByRole("heading", { level: 1, name: SECOND }));
  const second = await householdNamed(SECOND);
  await checkRoles("the second household", second, "owner", null);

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
} catch (err) {
  failures++;
  console.log(`FAIL  stopped early: ${String(err instanceof Error ? err.stack : err)}`);
  for (const [i, context] of browser.contexts().entries()) {
    for (const page of context.pages()) {
      console.log(`      page ${i} at ${page.url()}: ${(await page.locator("body").innerText()).replaceAll(/\s+/g, " ").slice(0, 600)}`);
      await shot(page, `failed-${i}`);
    }
  }
} finally {
  await browser.close();
  await db.end();
}
console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
process.exitCode = failures ? 1 : 0;
