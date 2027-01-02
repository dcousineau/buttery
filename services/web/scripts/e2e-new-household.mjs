/* global console, setTimeout */
// End-to-end check that a brand-new household gets its group: Track A of
// docs/plans/2026-12-27-household-groups-e2e-test-plan.md. Drives the real app in a
// browser, and after each step asks Postgres and the group host. LOCAL STACK ONLY.
//
//   node services/web/scripts/e2e-new-household.mjs [--shots=<dir>]
//
// Needs a member account (E2E_MEMBER, `sous` by default) that is in no household: only
// such a person is shown onboarding. Everything it makes is called `A-<stamp> …`. It
// deletes that at the end, groups included, and first clears what a stopped run left.
import {
  APP,
  CHEF,
  HOST,
  PDS,
  SOUS,
  act,
  askHost,
  axe,
  browser,
  check,
  db,
  householdNamed,
  one,
  passPds,
  recordsIn,
  run,
  same,
  section,
  shot,
  signIn,
  spaceOf,
  title,
  until,
  xrpc,
} from "./e2e-household-lib.mjs";

const SAVED_RECIPE = "recipes.buttery.savedRecipe";
const COLLECTION = "recipes.buttery.collection";
const ELSEWHERE = "did:plc:ewvi7nxzyoun6zhxrhs64oiz";
const CID = "bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm";
const stamp = Date.now().toString(36);
const named = (rest) => `A-${stamp} ${rest}`;
const label = (rest) => `a-${stamp}-${rest}`;
const HOME = named("Kitchen!");
const HOME_HANDLE = label("kitchen");
const [ONE, TWO, SOUP] = ["one", "two", "soup"].map((name) => `a-e2e-${name}-${stamp}`);
const TOAST = named("toast");
const { domain } = await (async () => ({ domain: (await xrpc(HOST, "com.atproto.server.describeServer")).body.availableUserDomains[0] }))();
const hostDid = (await xrpc(HOST, "com.atproto.server.describeServer")).body.did;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// --- asking the host and Postgres -----------------------------------------

const handleHolder = async (name) => (await xrpc(HOST, "com.atproto.identity.resolveHandle", { params: { handle: `${name}${domain}` } })).body.did ?? null;

async function groupsOf(person) {
  const dids = [];
  let cursor;
  do {
    const { body } = await askHost(person, "org.atgrp.internal.getActorGroups", { actor: person.did, ...(cursor ? { cursor } : {}) });
    dids.push(...body.groups.map((group) => group.did));
    cursor = body.cursor;
  } while (cursor);
  return dids;
}
/** Everything a person has founded or is in, to show that a refusal added nothing. */
async function holdings(person) {
  const { rows } = await db.query("select id from household where created_by_did = $1 order by id", [person.did]);
  return JSON.stringify([rows.map((row) => row.id), (await groupsOf(person)).toSorted((a, b) => a.localeCompare(b))]);
}
async function rolesOnHost(group) {
  const { body } = await askHost(CHEF, "org.atgrp.internal.listMembers", { group });
  const roles = (person) => {
    const names = body.members?.find((m) => m.actor.did === person.did)?.roles.map((r) => r.role);
    return names ? (names.includes("admin") ? "owner" : "member") : null;
  };
  return { chef: roles(CHEF), sous: roles(SOUS) };
}
async function checkRoles(what, household, chef, sous) {
  const { rows } = await db.query("select did, role from household_member where household_id = $1 and deleted_at is null", [household.id]);
  const inApp = (person) => rows.find((row) => row.did === person.did)?.role ?? null;
  const app = { chef: inApp(CHEF), sous: inApp(SOUS) };
  check(`${what}: Postgres`, same(app, { chef, sous }), app);
  const host = await rolesOnHost(household.group_did);
  check(`${what}: group host`, same(host, { chef, sous }), host);
}

/** A new household, complete in all three places. */
async function checkMade(page, name, handle, founder) {
  await title(page, name).or(page.getByText(name).first()).first().waitFor();
  const { rows } = await db.query("select h.id, h.group_handle, h.created_by_did, g.* from household h left join household_group g on g.household_id = h.id where h.name = $1", [
    name,
  ]);
  check(`"${name}": one household in Postgres, with its group and handle`, rows.length === 1 && rows[0].state === "active" && rows[0].group_handle === `${handle}${domain}`, rows);
  const [home] = rows;
  check("…its group has that handle on the host", (await handleHolder(handle)) === home.group_did);
  const group = await askHost(founder, "org.atgrp.internal.getGroup", { group: home.group_did });
  check("…and the household's name", group.status === 200 && JSON.stringify(group.body).includes(name), group);
  const { body } = await askHost(founder, "org.atgrp.internal.listMembers", { group: home.group_did });
  const members = body.members?.map((m) => ({ did: m.actor.did, admin: m.roles.some((r) => r.role === "admin") }));
  check("…its founder is its only member, and an owner", same(members, [{ did: founder.did, admin: true }]), members);
  const space = await askHost(founder, "org.atgrp.internal.listSpaceRecords", spaceOf(home));
  check("…and the household space is there", space.status === 200, space);
  return home;
}

// --- the app ---------------------------------------------------------------

/**
 * Call one of the app's server functions past the UI, as whoever the page is signed
 * in as: what it answered, or `threw` with the message.
 */
const call = (page, fn, ...args) =>
  page.evaluate(
    async ([name, given]) => {
      const api = await import("/src/lib/api/index.ts");
      return api[name](...given).catch((err) => ({ threw: err.message }));
    },
    [fn, args],
  );
const refused = (answer, message) => typeof answer?.threw === "string" && message.test(answer.threw);

const handleField = (page) => page.getByLabel("Groups handle");
const says = (page) =>
  page
    .locator('[data-slot="field"]')
    .filter({ has: handleField(page) })
    .getByRole("status");
const preview = (page) => page.locator('[data-slot="handle-preview"]');
const saysNow = (page, text) => says(page).filter({ hasText: text }).waitFor();
const hasFocus = (locator) => locator.evaluate((el) => el === el.ownerDocument.activeElement);

const openSettings = (page) => page.goto(`${APP}/settings/household`, { waitUntil: "networkidle" });
async function openCreateAnother(page) {
  await openSettings(page);
  await page.getByRole("button", { name: "create another" }).click();
  await page.getByLabel("New household name").waitFor();
}
async function openOnboardingForm(page) {
  await page.goto(`${APP}/onboarding`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Create a household" }).first().click();
  await page.getByLabel("Household name").waitFor();
}
const createButton = (page) => page.locator("form").getByRole("button", { name: /^(Create a household|Creating…)$/ });
/** The browser's request for `fn` that carries `text`. */
const isPostWith = (text) => (request) => request.method() === "POST" && (request.postData() ?? "").includes(text);

async function goInto(page, name) {
  await page.goto(`${APP}/household`, { waitUntil: "networkidle" });
  if (!page.url().endsWith("/households/switch")) {
    await page.getByRole("button", { name: /^Account menu/ }).click();
    await page.getByRole("menuitem", { name: "Switch household" }).click();
    await page.waitForURL(`${APP}/households/switch`);
  }
  await page.locator('[data-slot="card"]').filter({ hasText: name }).getByRole("button", { name: "Enter" }).click();
  await page.waitForURL(`${APP}/household`);
  await page.waitForLoadState("networkidle");
}
async function deleteOpenHousehold(page, household) {
  await openSettings(page);
  await page.getByRole("button", { name: "Delete household" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete household" }).click();
  await until("the household to go", async () => (await one("select deleted_at from household where id = $1", [household.id])).deleted_at);
  await page.waitForURL(/\/(onboarding|households\/switch|household)$/);
}

/** Stands in for a recipe the sweep found, by a publisher in no household here. */
const publicRecipe = (id) =>
  db.query("insert into recipe (id, origin, visibility, name, did, rkey, uri, cid) values ($1, 'sync', 'public', $1, $2, $1, $3, $4)", [
    id,
    ELSEWHERE,
    `at://${ELSEWHERE}/exchange.recipe.recipe/${id}`,
    CID,
  ]);
async function saveToBox(page, id) {
  await page.goto(`${APP}/household/recipes/${id}`, { waitUntil: "networkidle" });
  await act(page.getByRole("button", { name: "Save to my box" }).first(), page.getByRole("button", { name: /^Favorite/ }));
}
const boxRow = (household, recipeId) => one("select publish_state, rkey from household_recipe where household_id = $1 and recipe_id = $2", [household.id, recipeId]);
async function checkInSpace(what, household, recipeId, person, holds) {
  const row = await until(what, async () => {
    const found = await boxRow(household, recipeId);
    return found?.publish_state === "synced" && found;
  });
  const record = (await recordsIn(household, SAVED_RECIPE, person)).get(row.rkey);
  check(what, Boolean(record) && holds(record), record);
  return row;
}

/** Report what axe finds. Shared components are Track C's to fix, so nothing here fails on it. */
async function reportAxe(page, screen, scope) {
  // Let entrance animations end: half-faded text reads as a contrast problem.
  await pause(400);
  for (const found of await axe(page, scope)) console.log(`A11Y  ${screen}: ${found.impact} ${found.id} (${found.help}) ${found.nodes.join(" | ")}`);
}

const pageErrors = [];
function watch(page) {
  page.on("pageerror", (err) => pageErrors.push(`${page.url()}: ${err.message}`));
  return page;
}

/** Remove every trace of the households this script made, on the host too, whatever state a run left them in. */
async function clearOwn() {
  const { rows } = await db.query(
    "select h.id, h.name, g.group_did from household h left join household_group g on g.household_id = h.id where h.name ~ '^A-[a-z0-9]{8} ' and h.created_by_did = any($1)",
    [[CHEF.did, SOUS.did]],
  );
  for (const { id, name, group_did: group } of rows) {
    let gone = !group;
    for (const person of group ? [CHEF, SOUS] : []) {
      const { body } = await xrpc(PDS, "com.atproto.server.getServiceAuth", { params: { aud: hostDid, lxm: "org.atgrp.internal.deleteGroup" }, token: person.jwt });
      gone ||= (await xrpc(HOST, "org.atgrp.internal.deleteGroup", { body: { group }, token: body.token })).status === 200;
    }
    if (!gone) console.log(`NOTE  the group of "${name}" (${group}) stays on the local host`);
    if (group) await db.query("delete from atproto_oauth_session where key = $1", [group]);
    await db.query("update session set active_household_id = null where active_household_id = $1", [id]);
    await db.query("delete from household where id = $1", [id]);
  }
  await db.query("delete from recipe where id like 'a-e2e-%' or name ~ '^A-[a-z0-9]{8} '");
}

await run(async () => {
  await clearOwn();
  const already = await one("select h.name from household_member m join household h on h.id = m.household_id where m.did = $1 and m.deleted_at is null and h.deleted_at is null", [
    SOUS.did,
  ]);
  if (already) throw new Error(`${SOUS.handle} is in "${already.name}", so this run cannot show onboarding. Use another E2E_MEMBER.`);
  try {
    await steps();
  } finally {
    await clearOwn();
  }
  const left = await one("select count(*)::int as n from household where name ~ '^A-[a-z0-9]{8} ' and created_by_did = any($1)", [[CHEF.did, SOUS.did]]);
  check("nothing of this run is left behind", left.n === 0, left);
});

async function steps() {
  for (const id of [ONE, TWO, SOUP]) await publicRecipe(id);

  console.log("\n== A7: a household for someone who already has one ==");
  const chef = watch(await signIn(CHEF));
  if (chef.url().endsWith("/onboarding")) {
    await openOnboardingForm(chef);
    await chef.getByLabel("Household name").fill(HOME);
    await saysNow(chef, "Available");
    await createButton(chef).click();
    await chef.waitForURL(`${APP}/household`);
  } else {
    if (chef.url().endsWith("/households/switch")) {
      await chef.getByRole("button", { name: "Enter" }).first().click();
      await chef.waitForURL(`${APP}/household`);
    }
    await openCreateAnother(chef);
    await reportAxe(chef, "create-another dialog");
    await chef.getByRole("button", { name: "Create another" }).click();
    await chef.getByRole("alert").filter({ hasText: "Give the new household a name." }).waitFor();
    await chef.getByLabel("New household name").fill(HOME);
    await saysNow(chef, "Available");
    check("the dialog suggests a handle from the name", (await handleField(chef).inputValue()) === HOME_HANDLE, await handleField(chef).inputValue());

    // Escape while it is being made must not hide a change that is still happening.
    await chef.route("**/_serverFn/**", async (route) => {
      if (isPostWith(HOME_HANDLE)(route.request())) await pause(1500);
      await route.continue();
    });
    await chef.getByRole("button", { name: "Create another" }).click();
    await chef.getByRole("button", { name: "Creating…" }).waitFor();
    await chef.keyboard.press("Escape");
    await pause(300);
    check("Escape does not close the dialog while the household is being made", await chef.getByRole("dialog").isVisible());
    await title(chef, HOME).waitFor();
    await chef.unroute("**/_serverFn/**");
  }
  const home = await checkMade(chef, HOME, HOME_HANDLE, CHEF);

  const SECOND = named("🧈家族");
  await openCreateAnother(chef);
  await chef.getByLabel("New household name").fill(SECOND);
  await saysNow(chef, "Available");
  check("a name partly in other letters gives a handle of the rest", (await handleField(chef).inputValue()) === `a-${stamp}`, await handleField(chef).inputValue());
  await chef.getByRole("button", { name: "Create another" }).click();
  await title(chef, SECOND).waitFor();
  const second = await checkMade(chef, SECOND, `a-${stamp}`, CHEF);
  check("the two households have different groups", second.group_did !== home.group_did);

  await saveToBox(chef, TWO);
  await checkInSpace("a recipe saved in the second lands in its space", second, TWO, CHEF, (r) => r.addedBy === CHEF.did);
  await goInto(chef, HOME);
  await saveToBox(chef, ONE);
  const oneRow = await checkInSpace("one saved in the first lands in the first's", home, ONE, CHEF, (r) => r.addedBy === CHEF.did);
  check("…and only there", !(await boxRow(second, ONE)) && !(await recordsIn(second, SAVED_RECIPE, CHEF)).has(oneRow.rkey));
  for (const [name, mine, other] of [
    [HOME, ONE, TWO],
    [SECOND, TWO, ONE],
    [HOME, ONE, TWO],
  ]) {
    if (name !== HOME || !(await chef.getByRole("heading", { name: HOME }).count())) await goInto(chef, name);
    await chef.goto(`${APP}/household/recipes`, { waitUntil: "networkidle" });
    check(`switching to "${name}" shows its box, not the other's`, (await chef.getByText(mine).count()) > 0 && (await chef.getByText(other).count()) === 0);
  }

  console.log("\n== A8: settings, as an owner ==");
  await openSettings(chef);
  const account = section(chef, "Household account");
  check(
    "the handle is shown, and connected",
    (await account.getByText(`@${HOME_HANDLE}${domain}`).isVisible()) && (await account.getByText("Connected", { exact: true }).isVisible()),
  );
  check("…with a note that it can change in a later update", await account.getByText(/can’t be changed yet.*future update/).isVisible());
  check("…and a link to Atmosphere Groups", (await account.getByRole("link").getAttribute("href")) === "https://atmospheregroups.org/");
  check("nothing there edits the handle or converts the household", (await account.getByRole("textbox").count()) + (await account.getByRole("button").count()) === 0);
  await reportAxe(chef, "settings, owner");
  await shot(chef, "a-settings-owner");

  console.log("\n== A1: a first sign-in is held on onboarding ==");
  const sous = watch(await signIn(SOUS));
  check("signing in lands on onboarding", sous.url() === `${APP}/onboarding`, sous.url());
  for (const path of ["/household", "/settings/household", "/households", "/household/recipes"]) {
    await sous.goto(`${APP}${path}`, { waitUntil: "networkidle" });
    check(`${path} leads back there`, sous.url() === `${APP}/onboarding`, sous.url());
  }
  await reportAxe(sous, "onboarding");

  console.log("\n== A2: the suggested handle ==");
  await openOnboardingForm(sous);
  const name = sous.getByLabel("Household name");
  const handle = handleField(sous);
  check("nothing is suggested before there is a name", (await handle.inputValue()) === "" && (await preview(sous).count()) === 0);
  check("…and nothing can be submitted", await createButton(sous).isDisabled());
  for (const [typed, expected] of [
    [`A-${stamp} Père & Fils`, new RegExp(`^${label("pere-and-fils")}$`)],
    [`a ${stamp} kitchen`, new RegExp(`^${HOME_HANDLE}-2$`)],
    ["🧈🧈", /^household(-\w+)?$/],
    ["Кухня", /^household(-\w+)?$/],
    [`A-${stamp} ${"very ".repeat(20)}`, new RegExp(`^${label("very")}[a-z-]*[a-z]$`)],
  ]) {
    await name.fill(typed);
    await until(`a suggestion for ${typed}`, async () => expected.test(await handle.inputValue()) && (await says(sous).innerText()).startsWith("Available"));
    const got = await handle.inputValue();
    check(`"${typed.slice(0, 40)}" suggests a handle that is allowed and free (${got})`, /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(got) && (await handleHolder(got)) === null, got);
    check("…and previews it in full", (await preview(sous).innerText()) === `@${got}${domain}`, await preview(sous).innerText());
  }
  await name.fill(`a ${stamp} kitchen`);
  await saysNow(sous, "was taken");
  check("a name another household has says why its handle differs", (await says(sous).innerText()).includes(HOME_HANDLE));
  await name.fill("k".repeat(100));
  check("a name stops at 64 characters", (await name.inputValue()).length === 64);
  await handle.fill(label("mine"));
  await name.fill(named("something else"));
  await saysNow(sous, "Available");
  check("a handle typed by hand stays when the name changes", (await handle.inputValue()) === label("mine"));

  console.log("\n== A3, A4, A5: handles that may not be ==");
  const before = await holdings(SOUS);
  const LONG = "l".repeat(64);
  for (const [typed, message, kept = typed] of [
    ["two words", /only letters/],
    ["a_b", /only letters/],
    ["né", /only letters/],
    ["a.b", /only letters/],
    [`${HOME_HANDLE}${domain}`, /only letters/],
    ["-front", /start or end with a hyphen/],
    ["back-", /start or end with a hyphen/],
    [LONG, /at most 63/],
    ["", /Pick a handle/],
    [HOME_HANDLE, /Taken/],
    // Reserved by the host (RESERVED_ADDRESSES), which answers as for a taken one.
    ["admin", /Taken/],
    ["Buttery", /Taken/, "buttery"],
    [` @${HOME_HANDLE.toUpperCase()} `, /Taken/, HOME_HANDLE],
  ]) {
    await name.fill(named("refused"));
    await handle.fill(typed);
    await saysNow(sous, message);
    check(
      `"${typed.slice(0, 30)}" is refused as it is typed`,
      (await handle.getAttribute("aria-invalid")) === "true" && (await handle.inputValue()) === kept,
      await handle.inputValue(),
    );
    await createButton(sous).click();
    await until("the form to settle", () => createButton(sous).isEnabled());
    check(
      "…and when submitted, with focus on it and the name kept",
      (await hasFocus(handle)) && sous.url() === `${APP}/onboarding` && (await name.inputValue()) === named("refused"),
      sous.url(),
    );
  }
  await reportAxe(sous, "onboarding form with a refused handle");
  await shot(sous, "a-refused-handle");
  for (const [typed, message] of [
    ["two words", /only letters/],
    ["a_b", /only letters/],
    ["-front", /hyphen/],
    ["back-", /hyphen/],
    [LONG, /at most 63/],
    ["", /Pick a handle/],
    [null, /Pick a handle/],
  ]) {
    const answer = await call(sous, "createHousehold", { name: named("direct"), handle: typed });
    check(`the server refuses ${JSON.stringify(typed)?.slice(0, 20)} too`, refused(answer, message), answer);
  }
  const taken = await call(sous, "createHousehold", { name: named("direct"), handle: HOME_HANDLE });
  check("the server refuses a taken handle", taken.status === "handle_taken", taken);
  const reserved = await call(sous, "createHousehold", { name: named("direct"), handle: "admin" });
  check("the server refuses a reserved handle", reserved.status === "handle_taken", reserved);
  for (const bad of ["", "   ", "n".repeat(65), null]) {
    const answer = await call(sous, "createHousehold", { name: bad, handle: label("free") });
    check(`the server refuses the name ${JSON.stringify(bad).slice(0, 10)}`, refused(answer, /Household name/), answer);
  }
  check("none of that made a household or a group", (await holdings(SOUS)) === before);

  await handle.fill(label("race"));
  await saysNow(sous, "Available");
  const raced = await call(chef, "createHousehold", { name: named("racer"), handle: label("race") });
  await createButton(sous).click();
  await sous.getByRole("alert").filter({ hasText: "Someone else just took that handle" }).waitFor();
  check(
    "a handle taken after it was checked is refused at submit, keeping the form",
    raced.status === "ok" && (await hasFocus(handle)) && (await handle.inputValue()) === label("race") && (await name.inputValue()) === named("refused"),
  );
  check("…and is marked taken", /Taken/.test(await says(sous).innerText()));
  await reportAxe(sous, "onboarding form with an error");
  check("…and nothing was made", (await holdings(SOUS)) === before);

  // Postgres cannot store a NUL, so this gets as far as the last step: group, sign-in and space all made.
  const broken = await call(sous, "createHousehold", { name: `${named("broken")}\u0000`, handle: label("broken") });
  check("a failure in the last step is reported", refused(broken, /wasn’t created/), broken);
  check("…and takes the group away again", (await holdings(SOUS)) === before && (await handleHolder(label("broken"))) === null);
  check("…leaving its handle free", (await call(sous, "checkHouseholdHandle", { handle: label("broken"), orSimilar: false })).available === true);

  await handle.fill(label("lost"));
  await saysNow(sous, "Available");
  await sous.route("**/_serverFn/**", (route) => (isPostWith(label("lost"))(route.request()) ? route.abort() : route.continue()));
  await createButton(sous).click();
  await sous.getByRole("alert").filter({ hasText: /\w/ }).first().waitFor();
  check("losing the connection says so and keeps the form", (await handle.inputValue()) === label("lost") && (await name.inputValue()) === named("refused"));
  check("…with the button ready to try again", await createButton(sous).isEnabled());
  await sous.unroute("**/_serverFn/**");
  check("…and nothing made", (await holdings(SOUS)) === before);

  await sous.route("**/_serverFn/**", (route) => (route.request().method() === "GET" ? route.abort() : route.continue()));
  await handle.fill(label("unchecked"));
  await saysNow(sous, "Couldn’t check");
  check("a handle that could not be checked does not block the form", (await createButton(sous).isEnabled()) && (await handle.getAttribute("aria-invalid")) === null);
  await sous.unroute("**/_serverFn/**");

  console.log("\n== A9: invited while in no household ==");
  await goInto(chef, HOME);
  await openSettings(chef);
  const inviteSous = async () => {
    await chef.getByLabel("Handle to invite").fill(SOUS.handle);
    await chef.getByRole("button", { name: "Create invite" }).click();
    await chef.getByText("Invite link", { exact: true }).waitFor();
    return chef.locator("input[readonly]").inputValue();
  };
  await inviteSous();
  await sous.goto(`${APP}/onboarding`, { waitUntil: "networkidle" });
  const card = sous.locator('[data-slot="card"]').filter({ hasText: HOME });
  check("the invitation is waiting on onboarding", await card.getByRole("button", { name: "Accept invite" }).isVisible());
  await reportAxe(sous, "onboarding with an invitation");
  await shot(sous, "a-onboarding-invited");
  await card.getByRole("button", { name: "Decline" }).click();
  await sous.getByText("No invitations yet").waitFor();
  await checkRoles("declined", home, "owner", null);
  await openSettings(chef);
  await inviteSous();
  await sous.getByRole("button", { name: "Check again" }).click();
  await card.getByRole("button", { name: "Accept invite" }).click();
  await sous.waitForURL(`${APP}/household`);
  await checkRoles("accepted", home, "owner", "member");
  await sous.goto(`${APP}/household/recipes`, { waitUntil: "networkidle" });
  check("sous sees what is in the box", (await sous.getByText(ONE).count()) > 0);
  await saveToBox(sous, SOUP);
  const soupRow = await checkInSpace("what sous saves reaches the space, and chef reads it", home, SOUP, CHEF, (r) => r.addedBy === SOUS.did);
  await openSettings(sous);
  const theirs = section(sous, "Household account");
  check("A8: a member sees the handle", await theirs.getByText(`@${HOME_HANDLE}${domain}`).isVisible());
  check(
    "…read-only, with no owner's controls",
    (await theirs.getByRole("button").count()) === 0 && (await sous.getByRole("button", { name: /^(Rename|Delete household|Create invite|Make owner|Remove)$/ }).count()) === 0,
  );
  await reportAxe(sous, "settings, member");
  for (const [fn, ...args] of [
    ["renameHousehold", { householdId: home.id, name: named("hijacked") }],
    ["deleteHousehold", home.id],
    ["createInvite", { householdId: home.id, role: "owner", maxUses: 1 }],
    ["removeMember", { householdId: home.id, did: CHEF.did }],
    ["setMemberRole", { householdId: home.id, did: SOUS.did, role: "owner" }],
    ["reconnectHouseholdAccount", home.id],
  ]) {
    const answer = await call(sous, fn, ...args);
    check(`a member calling ${fn} directly is refused`, refused(answer, /permission/), answer);
  }

  console.log("\n== A10: roles, removal, rejoining, leaving ==");
  await openSettings(chef);
  await act(chef.getByRole("button", { name: "Make owner" }), chef.getByRole("button", { name: "Make member" }));
  await checkRoles("promoted", home, "owner", "owner");
  await act(chef.getByRole("button", { name: "Make member" }), chef.getByRole("button", { name: "Make owner" }));
  await checkRoles("demoted", home, "owner", "member");
  await sous.goto(`${APP}/household/recipes`, { waitUntil: "networkidle" });
  await chef.getByRole("button", { name: "Remove", exact: true }).click();
  await reportAxe(chef, "remove-member dialog");
  await chef.getByRole("dialog").getByRole("button", { name: "Remove", exact: true }).click();
  await chef.getByRole("heading", { name: "Members (1)" }).waitFor();
  await checkRoles("removed", home, "owner", null);
  const shut = await askHost(SOUS, "org.atgrp.internal.listSpaceRecords", spaceOf(home));
  check("the host no longer lets sous read the box", shut.body.error === "NotAuthorized", shut);
  for (const [fn, arg] of [
    ["listHouseholdMembers", home.id],
    ["switchActiveHousehold", home.id],
    ["getHouseholdAccount", home.id],
  ]) {
    const answer = await call(sous, fn, arg);
    check(`nor does the app (${fn})`, refused(answer, /not a member/), answer);
  }
  await sous.goto(`${APP}/household/recipes`, { waitUntil: "networkidle" });
  check("sous is back on onboarding", sous.url() === `${APP}/onboarding`, sous.url());
  check("what sous had saved stays with the household", (await recordsIn(home, SAVED_RECIPE, CHEF)).has(soupRow.rkey));

  await openSettings(chef);
  const link = await inviteSous();
  const visitor = watch(await (await browser.newContext()).newPage());
  await visitor.route("https://typeahead.waow.tech/**", (route) => route.abort());
  await visitor.goto(link, { waitUntil: "networkidle" });
  check("a signed-out person sees who invites them to what", (await visitor.getByText(HOME).isVisible()) && (await visitor.getByText(`@${CHEF.handle}`).isVisible()));
  await reportAxe(visitor, "invite, signed out");
  await visitor.getByRole("button", { name: "Sign in to accept" }).click();
  await visitor.getByLabel("Atmosphere handle").fill(SOUS.handle);
  await visitor.locator("form").getByRole("button", { name: "Sign in", exact: true }).click();
  await passPds(visitor, SOUS);
  await visitor.waitForURL(link);
  await visitor.getByRole("button", { name: "Accept invite" }).waitFor();
  await reportAxe(visitor, "invite, signed in");
  await visitor.getByRole("button", { name: "Accept invite" }).click();
  await visitor.waitForURL(`${APP}/household`);
  await checkRoles("rejoined by link, signing in on the way", home, "owner", "member");
  await openSettings(visitor);
  await visitor.getByRole("button", { name: "Leave household" }).click();
  await visitor.getByRole("dialog").getByRole("button", { name: "Leave", exact: true }).click();
  await visitor.waitForURL(`${APP}/onboarding`);
  await checkRoles("left", home, "owner", null);
  await visitor.goto(link, { waitUntil: "networkidle" });
  check("the used invite says it is spent", await visitor.getByRole("heading", { name: "Invite unavailable" }).isVisible());
  await reportAxe(visitor, "invite unavailable");
  await openSettings(chef);
  const pulled = await inviteSous();
  await chef.getByRole("button", { name: "Revoke" }).first().click();
  await chef.getByRole("dialog").getByRole("button", { name: "Revoke" }).click();
  await until("the revoke", () => one("select 1 from household_invite where household_id = $1 and status = 'revoked'", [home.id]));
  const late = await call(visitor, "acceptInvite", pulled.split("/invite/")[1]);
  check("a revoked invite lets nobody in", refused(late, /./), late);
  await checkRoles("after that", home, "owner", null);
  await visitor.context().close();

  console.log("\n== A1, A6: the first household, clicked twice on a slow connection ==");
  const FIRST = named("the longest name a household can be given here ok").padEnd(64, "x");
  await openOnboardingForm(sous);
  await name.fill(FIRST);
  await handle.fill(label("first"));
  await saysNow(sous, "Available");
  let sent = 0;
  await sous.route("**/_serverFn/**", async (route) => {
    if (isPostWith(label("first"))(route.request())) {
      sent++;
      await pause(1500);
    }
    await route.continue();
  });
  await createButton(sous).dblclick();
  await sous.getByRole("button", { name: "Creating…" }).waitFor();
  check("the button waits while it is being made", await sous.getByRole("button", { name: "Creating…" }).isDisabled());
  await name.press("Enter");
  await handle.press("Enter");
  await sous.waitForURL(`${APP}/household`);
  await sous.unroute("**/_serverFn/**");
  check("two clicks and two Enters sent one request", sent === 1, sent);
  let first = await checkMade(sous, FIRST, label("first"), SOUS);
  await sous.goBack({ waitUntil: "networkidle" }).catch(() => {});
  await sous.goto(`${APP}/onboarding`, { waitUntil: "networkidle" });
  check("going back to onboarding leads to the household", sous.url() === `${APP}/household`, sous.url());
  await sous.reload({ waitUntil: "networkidle" });
  check("so does reloading", sous.url() === `${APP}/household`, sous.url());

  console.log("\n== A11: rename and delete ==");
  await openSettings(sous);
  await sous.getByRole("button", { name: "Rename" }).click();
  await reportAxe(sous, "rename form");
  await sous.getByLabel("Household name", { exact: true }).fill("  ");
  await sous.getByRole("button", { name: "Save" }).click();
  await sous.getByRole("alert").filter({ hasText: "Give your household a name." }).waitFor();
  const RENAMED = named("Renamed");
  await sous.getByLabel("Household name", { exact: true }).fill(RENAMED);
  await act(sous.getByRole("button", { name: "Save" }), title(sous, RENAMED));
  const renamed = await one("select name, group_handle from household where id = $1", [first.id]);
  check(
    "renaming keeps the handle",
    renamed.name === RENAMED && renamed.group_handle === `${label("first")}${domain}` && (await handleHolder(label("first"))) === first.group_did,
    renamed,
  );
  check(
    "…also on screen",
    await section(sous, "Household account")
      .getByText(`@${label("first")}${domain}`)
      .isVisible(),
  );
  check("…and renames the group", JSON.stringify((await askHost(SOUS, "org.atgrp.internal.getGroup", { group: first.group_did })).body).includes(RENAMED));
  await deleteOpenHousehold(sous, first);
  await sous.waitForURL(`${APP}/onboarding`);
  check("deleting the only household leads to onboarding", true);
  const after = await householdNamed(RENAMED);
  check("Buttery is signed out of its group", after.state === "needs_reauth" && !(await one("select 1 from atproto_oauth_session where key = $1", [first.group_did])), after);
  check("the app no longer lists it", (await call(sous, "listMyHouseholds")).length === 0);
  for (const fn of ["switchActiveHousehold", "getHouseholdAccount", "deleteHousehold", "listInvites"]) {
    const answer = await call(sous, fn, first.id);
    check(`nor opens it by direct call (${fn})`, refused(answer, /not a member/), answer);
  }
  check("its group stays on the host, as built", (await handleHolder(label("first"))) === first.group_did);

  console.log("\n== A6: reloading while the household is being made ==");
  await openOnboardingForm(sous);
  await name.fill(named("reload"));
  await saysNow(sous, "Available");
  await Promise.all([sous.waitForRequest(isPostWith(label("reload"))), createButton(sous).click()]);
  await sous.reload({ waitUntil: "networkidle" });
  first = await until("the household", () => householdNamed(named("reload")));
  await sous.goto(`${APP}/onboarding`, { waitUntil: "networkidle" });
  check("the reload loses nothing", sous.url() === `${APP}/household`, sous.url());
  await checkMade(sous, named("reload"), label("reload"), SOUS);
  await deleteOpenHousehold(sous, first);

  console.log("\n== A6: onboarding open in two tabs ==");
  const mine = async () => (await call(sous, "listMyHouseholds")).map((h) => h.name);
  const tab = watch(await sous.context().newPage());
  for (const page of [sous, tab]) {
    await openOnboardingForm(page);
    await page.getByLabel("Household name").fill(named(page === tab ? "tab two" : "tab one"));
    await saysNow(page, "Available");
  }
  const beforeTabs = (await groupsOf(SOUS)).length;
  await Promise.all([createButton(sous).click(), createButton(tab).click()]);
  await Promise.all([sous.waitForURL(`${APP}/household`), tab.waitForURL(`${APP}/household`)]);
  let own = await mine();
  check("submitting both at once makes one household", own.length === 1, own);
  check("…and one group", (await groupsOf(SOUS)).length === beforeTabs + 1);
  await deleteOpenHousehold(sous, await householdNamed(own[0]));

  for (const page of [sous, tab]) await openOnboardingForm(page);
  await sous.getByLabel("Household name").fill(named("early"));
  await tab.getByLabel("Household name").fill(named("late"));
  await Promise.all([saysNow(sous, "Available"), saysNow(tab, "Available")]);
  await createButton(sous).click();
  await sous.waitForURL(`${APP}/household`);
  await createButton(tab).click();
  await tab.waitForURL(`${APP}/household`);
  own = await mine();
  check("a tab left open leads to the household made in the other", same(own, [named("early")]), own);
  check("…and leaves no second group", (await handleHolder(label("late"))) === null);
  await tab.close();
  await deleteOpenHousehold(sous, await householdNamed(named("early")));

  console.log("\n== A12: a recipe and a collection, in and out of the space ==");
  const { id: homeId } = home;
  const savedKeys = async () => [...(await recordsIn(home, SAVED_RECIPE, CHEF)).keys()].toSorted((a, b) => a.localeCompare(b));
  await db.query('update session set active_household_id = $1 where "userId" = (select id from "user" where did = $2)', [homeId, CHEF.did]);
  await chef.goto(`${APP}/household/recipes/new`, { waitUntil: "networkidle" });
  await chef.locator("#f-name").fill(TOAST);
  const lists = chef.locator("textarea:not(#f-text)");
  await lists.nth(0).fill("bread");
  await lists.nth(1).fill("Toast it.");
  await chef.locator("#f-attr").selectOption("person");
  await chef.getByPlaceholder("Deb Perelman").fill("Gran");
  await chef.getByRole("button", { name: `Save to ${HOME}` }).click();
  await title(chef, TOAST).waitFor();
  const { id: toast } = await one("select id from recipe where name = $1", [TOAST]);
  const others = async () => (await savedKeys()).filter((key) => ![made.rkey, oneRow.rkey].includes(key));
  const made = await checkInSpace("a household recipe is in the space", home, toast, CHEF, (r) => r.recipe?.name === TOAST);
  const keysMade = await savedKeys();
  await chef.goto(`${APP}/household/recipes/${toast}/edit`, { waitUntil: "networkidle" });
  await chef.locator("#f-name").fill(`${TOAST} edited`);
  await act(chef.getByRole("button", { name: "Save changes" }), title(chef, `${TOAST} edited`));
  const edited = await checkInSpace("editing it changes that record", home, toast, CHEF, (r) => r.recipe?.name === `${TOAST} edited`);
  check("…and makes no other", edited.rkey === made.rkey && same(await savedKeys(), keysMade), await savedKeys());
  const kept = await others();

  const LIST = named("Weeknights");
  await chef.goto(`${APP}/household/recipes`, { waitUntil: "networkidle" });
  const show = chef.getByRole("button", { name: "Show collections" });
  if (await show.isVisible()) await show.click();
  await chef.getByRole("button", { name: "New collection" }).click();
  await chef.getByLabel("Name the new collection").fill(LIST);
  await chef.getByLabel("Name the new collection").press("Enter");
  const list = await until("the collection", () => one("select id from recipe_collection where household_id = $1 and name = $2 and publish_state = 'synced'", [homeId, LIST]));
  check("a collection is in the space", (await recordsIn(home, COLLECTION, CHEF)).get(list.id)?.name === LIST);
  await chef.goto(`${APP}/household/recipes/${toast}`, { waitUntil: "networkidle" });
  await chef.getByRole("button", { name: "Add to a collection" }).click();

  await chef
    .getByRole("dialog")
    .getByRole("checkbox", { name: new RegExp(LIST) })
    .click({ force: true });
  await until("the recipe in the collection's record", async () => (await recordsIn(home, COLLECTION, CHEF)).get(list.id)?.items?.[0]?.savedRecipe === made.rkey);
  check("adding the recipe to it reaches its record", true);
  await chef.goto(`${APP}/household/recipes/${ONE}`, { waitUntil: "networkidle" });
  await chef.getByRole("button", { name: "Remove", exact: true }).click();
  await chef.getByRole("dialog").getByRole("button", { name: "Remove", exact: true }).click();
  await until("the record to go", async () => !(await recordsIn(home, SAVED_RECIPE, CHEF)).has(oneRow.rkey));
  check("taking a recipe out of the box takes out its record, and only that", same(await others(), kept) && (await savedKeys()).includes(made.rkey) && !(await boxRow(home, ONE)));
  await chef.goto(`${APP}/household/recipes?c=${list.id}`, { waitUntil: "networkidle" });
  if (await show.isVisible()) await show.click();
  await chef.getByRole("navigation", { name: "Recipe collections" }).getByRole("link", { name: LIST }).hover();
  await chef.getByRole("button", { name: `Edit ${LIST}` }).click();
  await chef.getByRole("dialog").getByRole("button", { name: "Delete collection" }).click();
  await chef.getByRole("dialog").last().getByRole("button", { name: "Delete collection" }).click();
  await until("the collection's record to go", async () => !(await recordsIn(home, COLLECTION, CHEF)).has(list.id));
  check("deleting the collection takes out its record and leaves the recipes", same(await others(), kept) && (await savedKeys()).includes(made.rkey));

  console.log("\n== A11: deleting one of several ==");
  await deleteOpenHousehold(chef, home);
  const listed = (await call(chef, "listMyHouseholds")).map((h) => h.name);
  check("it is gone from the list, and the others are not", !listed.includes(HOME) && listed.includes(SECOND), listed);
  await chef.goto(`${APP}/households/switch`, { waitUntil: "networkidle" });
  check("…and from the switcher", (await chef.getByText(HOME).count()) === 0 && (await chef.getByText(SECOND).count()) > 0);
  await reportAxe(chef, "household switcher");

  check("no page threw an error", pageErrors.length === 0, pageErrors);
}
