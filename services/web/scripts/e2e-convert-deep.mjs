/* global console, process, URL */
// A deep end-to-end check of old households becoming groups (track B of
// docs/plans/2026-12-27-household-groups-e2e-test-plan.md). Each scenario seeds a
// household as it stood before groups, converts it in a real browser, and then asks
// the screen, Postgres and the group host. LOCAL STACK ONLY.
//
//   node services/web/scripts/e2e-convert-deep.mjs [--shots=<dir>] [--only=B3,B8]
//
// It stops nothing and restarts nothing. To hold a convert part-way it locks a row the
// convert needs; to make one fail part-way it cancels the query waiting for that row.
// Re-runnable: it deletes its rows and its groups at the end.
import { execFile } from "node:child_process";
import {
  APP,
  CHEF,
  HOST,
  PDS,
  SOUS,
  act,
  askHost,
  axe,
  check,
  db,
  householdNamed,
  invite,
  makeHousehold,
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
import { membersOnHost } from "./e2e-old-household.mjs";
import { alsoUnseed, householdId, recipeId, seedOld, seedPlans, snapshot, stamp, unseedAll } from "./e2e-convert-seed.mjs";

const SAVED_RECIPE = "recipes.buttery.savedRecipe";
const COLLECTION = "recipes.buttery.collection";
const DOMAIN = ".household.test";
const OWNER_ROLES = ["admin", "member"];
/** Someone in the household who has never signed in to Buttery. */
const STRANGER = { did: `did:plc:${"a".repeat(24)}` };
const only = process.argv
  .find((a) => a.startsWith("--only="))
  ?.slice("--only=".length)
  .split(",");

/** Households the app made during the run. */
const made = [];
const sorted = (list) => [...list].toSorted((a, b) => String(a).localeCompare(String(b)));
const handleOf = (key) => `deep-${key}-${stamp}`;

// --- the three places -----------------------------------------------------

const groupOf = (old) => one("select h.name, h.group_handle, g.* from household h left join household_group g on g.household_id = h.id where h.id = $1", [old.id]);
const rowsOf = async (old) => ({
  recipes: (await db.query("select recipe_id, rkey, publish_state, record_cid from household_recipe where household_id = $1", [old.id])).rows,
  collections: (await db.query("select id, name, publish_state, space_cid from recipe_collection where household_id = $1", [old.id])).rows,
});
const owes = async (old) => {
  const { recipes, collections } = await rowsOf(old);
  return [...recipes, ...collections].filter((row) => row.publish_state !== "synced").length;
};
const resolve = async (handle) => (await xrpc(HOST, "com.atproto.identity.resolveHandle", { params: { handle } })).body.did ?? null;
/** The groups this person is in, as the host has them. */
const groupsOf = async (person) => (await askHost(person, "org.atgrp.internal.getActorGroups", { actor: person.did })).body;

/** Call a host method that changes something, as a person. */
async function tellHost(person, nsid, body) {
  const { did: aud } = (await xrpc(HOST, "com.atproto.server.describeServer")).body;
  const auth = await xrpc(PDS, "com.atproto.server.getServiceAuth", { params: { aud, lxm: nsid }, token: person.jwt });
  return xrpc(HOST, nsid, { body, token: auth.body.token });
}
/** Delete every group this run made. Only an admin may, and each carries the run's stamp or belongs to a seeded household. */
async function deleteGroups(dids) {
  for (const person of [CHEF, SOUS]) {
    for (const group of (await groupsOf(person)).groups ?? []) {
      if (dids.has(group.did) || group.handle.includes(stamp)) await tellHost(person, "org.atgrp.internal.deleteGroup", { group: group.did });
    }
  }
  const left = [];
  for (const person of [CHEF, SOUS]) left.push(...((await groupsOf(person)).groups ?? []).filter((group) => dids.has(group.did)));
  return left;
}
const startGroupAs = (person, label) =>
  tellHost(person, "org.atgrp.internal.createGroup", { handle: `${label}${DOMAIN}`, displayName: label, joinPolicy: "approval", metaPublicRead: false });

/**
 * Everything that must hold of a converted household: its row, its group under that
 * handle, exactly these members, and one record for each recipe and collection, saying
 * what it should.
 */
async function checkConverted(label, old, { handle, members, by = CHEF }) {
  const home = await groupOf(old);
  check(`${label}: Postgres has its group, through the right owner`, home.state === "active" && home.authorized_by_did === by.did, home);
  check(`${label}: Postgres has its handle`, home.group_handle === `${handle}${DOMAIN}`, home.group_handle);
  check(`${label}: the host has the group under that handle`, (await resolve(home.group_handle)) === home.group_did);
  const roles = await membersOnHost(home);
  check(`${label}: exactly the right people are in the group`, same(sorted(Object.entries(roles)), sorted(Object.entries(members))), roles);
  await checkBox(label, old, home);
  return home;
}

async function checkBox(label, old, home) {
  await until(`${label}: everything to be written`, async () => (await owes(old)) === 0).catch(() => {});
  const { recipes, collections } = await rowsOf(old);
  check(`${label}: Postgres says all ${recipes.length + collections.length} rows are written`, (await owes(old)) === 0 && recipes.every((row) => row.rkey && row.record_cid), {
    recipes: recipes.filter((row) => row.publish_state !== "synced"),
    collections,
  });
  const onHost = await recordsIn(home, SAVED_RECIPE, CHEF);
  check(`${label}: the host has those ${recipes.length} recipes, and no other`, same(sorted(onHost.keys()), sorted(recipes.map((row) => row.rkey))), [...onHost.keys()]);
  const wrong = recipes.filter((row) => old.holds.has(row.recipe_id) && !old.holds.get(row.recipe_id)(onHost.get(row.rkey) ?? {}));
  check(
    `${label}: each says what it should`,
    wrong.length === 0,
    wrong.map((row) => [row.recipe_id, onHost.get(row.rkey)]),
  );
  const lists = await recordsIn(home, COLLECTION, CHEF);
  check(`${label}: the host has those ${collections.length} collections, and no other`, same(sorted(lists.keys()), sorted(collections.map((row) => row.id))), [...lists.keys()]);
  for (const { id, name } of collections) {
    const { rows } = await db.query(
      "select hr.rkey from recipe_collection_entry e join household_recipe hr using (household_id, recipe_id) where e.collection_id = $1 order by e.position",
      [id],
    );
    const items = lists.get(id)?.items.map((item) => item.savedRecipe);
    check(
      `${label}: "${name}" has its ${rows.length} recipes in order`,
      lists.get(id)?.name === name &&
        same(
          items,
          rows.map((row) => row.rkey),
        ),
      items,
    );
  }
}

/** It is as old as it was: no group anywhere, no handle kept, nothing written. */
async function checkStillOld(label, old, before) {
  const home = await groupOf(old);
  check(`${label}: it has no group and no handle`, !home.group_did && home.group_handle === null, home);
  check(`${label}: not one row changed`, same(await snapshot(old.id, { everything: true }), before));
}

// --- the screen -----------------------------------------------------------

const account = (page) => section(page, "Household account");
const convertButton = (page) => account(page).getByRole("button", { name: "Convert to group" });
const handleField = (page) => account(page).getByLabel("Groups handle");
const available = (page) => account(page).getByText("Available", { exact: true }).waitFor();
const converted = (page) => account(page).getByText("Your household is a group now.");
const drafts = (page) => page.getByRole("img", { name: "Draft — only in Buttery" }).count();

const activate = (old, person) => db.query('update session set active_household_id = $1 where "userId" = (select id from "user" where did = $2)', [old.id, person.did]);
async function openSettings(page, person, old) {
  await activate(old, person);
  await page.goto(`${APP}/settings/household`, { waitUntil: "networkidle" });
  await title(page, old.name).waitFor();
}
async function openBox(page, person, old) {
  await activate(old, person);
  await page.goto(`${APP}/household/recipes`, { waitUntil: "networkidle" });
}
async function pick(page, handle) {
  await handleField(page).fill(handle);
  await available(page);
}
/** Convert in settings, the ordinary way. */
async function convert(page, person, old, handle) {
  await openSettings(page, person, old);
  if (handle) await pick(page, handle);
  else await available(page);
  const picked = await handleField(page).inputValue();
  await act(convertButton(page), converted(page));
  return picked;
}
/** Ask the server to convert, past the screen. Resolves to its answer, or `{ refused }`. */
const convertDirectly = (page, id, handle) =>
  page.evaluate(
    async ([household, label]) => {
      const api = await import("/src/lib/api/index.ts");
      return api.convertHousehold({ householdId: household, handle: label }).catch((err) => ({ refused: String(err.message ?? err) }));
    },
    [id, handle],
  );

/** What axe finds, printed for the accessibility track. Never fails the run. */
const findings = [];
async function audit(page, screen) {
  for (const { id, impact, nodes } of await axe(page)) findings.push(`${impact} ${id} — ${nodes.join(" | ")} — ${screen}`);
}

// --- sessions -------------------------------------------------------------

/** Run `work` while Buttery holds no session for this person. */
async function without(person, work) {
  const aside = `aside:${stamp}:${person.did}`;
  const move = (from, to) => db.query("update atproto_oauth_session set key = $2 where key = $1", [from, to]);
  await move(person.did, aside);
  try {
    return await work();
  } finally {
    // They may have signed in again meanwhile.
    if (await one("select 1 from atproto_oauth_session where key = $1", [person.did])) await db.query("delete from atproto_oauth_session where key = $1", [aside]);
    else await move(aside, person.did);
  }
}
/** Spoil the stored session: past its time, with a refresh token the account server will refuse. */
async function expire(person) {
  const { value } = await one("select value from atproto_oauth_session where key = $1", [person.did]);
  const stored = JSON.parse(value);
  Object.assign(stored.tokenSet, { expires_at: new Date(0).toISOString(), refresh_token: "ref-spent" });
  await db.query("update atproto_oauth_session set value = $2 where key = $1", [person.did, JSON.stringify(stored)]);
}

// --- holding a convert part-way -------------------------------------------

/**
 * Hold a row a convert needs, so it stops there until `release`. `cancel` makes the
 * query that waits for the row fail instead, as a lost connection would.
 */
async function hold(sql, args) {
  const client = await db.connect();
  await client.query("begin");
  await client.query(sql, args);
  const { pid } = (await client.query("select pg_backend_pid() as pid")).rows[0];
  const waiting = async () => (await db.query("select pid from pg_stat_activity where $1 = any(pg_blocking_pids(pid))", [pid])).rows.map((row) => row.pid);
  let held = true;
  return {
    reached: () => until("a convert to reach the held row", async () => (await waiting()).length > 0),
    cancel: async () => {
      for (const blocked of await waiting()) await db.query("select pg_cancel_backend($1)", [blocked]);
    },
    release: async () => {
      if (!held) return;
      held = false;
      await client.query("rollback");
      client.release();
    },
  };
}
/** Before the group is asked for: the convert is about to write the handle down. */
const holdBeforeGroup = (old) => hold("select 1 from household where id = $1 for update", [old.id]);
/** After the host made the group and its space, before Postgres records them. */
const holdAfterGroup = (old) => hold("select 1 from household_recipe where household_id = $1 for update", [old.id]);

/** Run the operator's command on one household. */
const migrate = (old) =>
  new Promise((done) => {
    execFile("pnpm", ["--filter", "@buttery/web", "migrate:households", "--household", old.id], { cwd: new URL("../../..", import.meta.url).pathname }, (err, stdout, stderr) =>
      done({ code: err ? err.code : 0, out: stdout + stderr }),
    );
  });

const scenarios = {
  async B2({ chef }) {
    const old = await seedOld("empty", `Deep empty ${stamp}`);
    const before = await snapshot(old.id, { everything: true });
    await openSettings(chef, CHEF, old);
    await available(chef);
    check("the offer is made from the name", (await handleField(chef).inputValue()) === `deep-empty-${stamp}`, await handleField(chef).inputValue());
    await audit(chef, "old settings, owner");
    await shot(chef, "deep-offer");

    // B6, on the way: what cannot be a handle.
    for (const [typed, says] of [
      ["has space", "Not allowed"],
      ["a_b", "Not allowed"],
      ["-edge", "can’t start or end"],
      ["edge-", "can’t start or end"],
      ["x".repeat(64), "at most 63"],
      ["", "Pick a handle"],
      ["été", "Not allowed"],
      ["dot.dot", "Not allowed"],
    ]) {
      await handleField(chef).fill(typed);
      const status = account(chef).getByRole("status").filter({ hasText: says });
      const said = await status.waitFor({ timeout: 5000 }).then(
        () => true,
        () => false,
      );
      await convertButton(chef).click();
      const focused = await handleField(chef).evaluate((input) => input === input.ownerDocument.activeElement);
      check(`"${typed.slice(0, 12)}" is refused in the form, with focus on it`, said && focused && (await handleField(chef).getAttribute("aria-invalid")) === "true", {
        said,
        focused,
      });
    }
    await audit(chef, "old settings, a handle that is not allowed");
    // A group Buttery knows nothing of: only the host can say its handle is gone. The
    // local host holds no names back, and says the same of those it would.
    const theirs = handleOf("theirs");
    await startGroupAs(SOUS, theirs);
    await handleField(chef).fill(theirs);
    await account(chef).getByText("Taken. Pick another one.").waitFor();
    await convertButton(chef).click();
    check("a handle somebody has is refused, with focus on it", await handleField(chef).evaluate((input) => input === input.ownerDocument.activeElement));
    await audit(chef, "old settings, a handle that is taken");
    for (const bad of ["a_b", "-edge", "", "x".repeat(64)]) {
      const answer = await convertDirectly(chef, old.id, bad);
      check(`the server refuses "${bad.slice(0, 12)}" too`, Boolean(answer.refused), answer);
    }
    const gone = await convertDirectly(chef, old.id, theirs);
    check("…and the one somebody has", gone.status === "handle_taken", gone);
    await checkStillOld("after every refusal", old, before);

    const upper = `Deep-EMPTY-${stamp}`;
    await handleField(chef).fill(upper);
    check("capitals become small letters", (await handleField(chef).inputValue()) === upper.toLowerCase());
    const picked = await convert(chef, CHEF, old, handleOf("empty"));
    await account(chef).getByText("Connected", { exact: true }).waitFor();
    check("the action is gone", (await convertButton(chef).count()) === 0 && (await handleField(chef).count()) === 0);
    check("the handle is shown", await account(chef).getByText(`@${picked}${DOMAIN}`).isVisible());
    check("nobody is said to be waiting", (await account(chef).getByText("Not in the group yet").count()) === 0);
    check("focus is on the result", await converted(chef).evaluate((p) => p.parentElement === p.ownerDocument.activeElement));
    await audit(chef, "converted settings");
    await shot(chef, "deep-converted");
    await checkConverted("empty box", old, { handle: picked, members: { [CHEF.did]: OWNER_ROLES } });
    await chef.reload({ waitUntil: "networkidle" });
    check("after a reload it is simply connected", (await account(chef).getByText("Connected", { exact: true }).isVisible()) && (await converted(chef).count()) === 0);
    const again = await convertDirectly(chef, old.id, handleOf("again"));
    check("asking again makes no second group", Boolean(again.refused) && (await resolve(`${handleOf("again")}${DOMAIN}`)) === null, again);
    return { empty: old };
  },

  /** B1, B3, B4, B12: a full box, three roles, everybody's screen before and after. */
  async B3({ chef, sous }) {
    const bulk = Array.from({ length: 60 }, (_, i) => [`bulk${i}`, i % 3 ? "draft" : "public", { added_by_did: i % 2 ? SOUS.did : CHEF.did }]);
    const kinds = [
      ["public", "public", { favorite: true }, "Halve the sugar"],
      ["published", "published"],
      ["draft", "draft", { added_by_did: SOUS.did }, "More salt\n\n🍲 — très bon"],
      ["full", "full", { favorite: true }],
      ["bare", "bare"],
      ["bigphoto", "bigPhoto"],
      ["lostphoto", "lostPhoto"],
    ];
    const old = await seedOld("full", `Deep full box ${stamp}`, {
      members: [
        [CHEF, "owner"],
        [SOUS, "member"],
        [STRANGER, "guest"],
        [{ did: `did:plc:${"b".repeat(24)}` }, "member", { deleted_at: new Date() }],
      ],
      recipes: [...kinds, ...bulk],
      collections: [
        ["all", `Everything ${stamp}`, [...kinds, ...bulk].map(([key]) => key).toReversed(), { description: "All of it, 山" }],
        ["two", `Two ${stamp}`, ["draft", "public"]],
        ["none", `Empty ${stamp}`, []],
      ],
    });
    await seedPlans(old, "draft");
    // The same public recipe and draft in a household that is not converted.
    const control = await seedOld("control", `Deep control ${stamp}`, {
      recipes: [
        ["public", "public"],
        ["draft", "draft"],
      ],
      collections: [["ctl", `Control ${stamp}`, ["draft"]]],
    });
    const [rows, all, others] = [await snapshot(old.id), await snapshot(old.id, { everything: true }), await snapshot(control.id, { everything: true })];

    console.log("  -- before (B1)");
    for (const [who, page, person] of [
      ["the owner", chef, CHEF],
      ["the member", sous, SOUS],
    ]) {
      await openBox(page, person, old);
      check(`${who} sees the old box, as drafts`, (await page.getByText(recipeId("draft")).count()) > 0 && (await drafts(page)) > 0);
      await page.goto(`${APP}/household/recipes/${recipeId("full")}`, { waitUntil: "networkidle" });
      check(`${who} can open a recipe in it`, await title(page, recipeId("full")).isVisible());
    }
    await audit(chef, "a recipe in an old household");
    await openSettings(sous, SOUS, old);
    check(
      "the member is told an owner can convert it, with no button",
      (await account(sous).getByText("Ask an owner to convert this household").isVisible()) && (await convertButton(sous).count()) === 0,
    );
    await audit(sous, "old settings, member");
    check("looking changed nothing", same(await snapshot(old.id, { everything: true }), all));

    console.log("  -- converting (B3, B4)");
    await convert(chef, CHEF, old, handleOf("full"));
    const waiting = await account(chef).getByText("Not in the group yet").innerText();
    check("only the person who never signed in is waiting", waiting.includes(STRANGER.did) && !waiting.includes(SOUS.handle), waiting);
    await audit(chef, "converted, with someone not in the group yet");
    await shot(chef, "deep-waiting");
    const home = await checkConverted("full box", old, { handle: handleOf("full"), members: { [CHEF.did]: OWNER_ROLES, [SOUS.did]: ["member"] } });
    check("the member reads all of it from the host", (await recordsIn(home, SAVED_RECIPE, SOUS)).size === old.holds.size);

    console.log("  -- after (B3, B12)");
    const now = await snapshot(old.id);
    check("every row that was there is still there, unchanged but for the group fields", same(now, rows), { before: rows.length, now: now.length });
    check("a household that shares recipes with it did not change at all", same(await snapshot(control.id, { everything: true }), others));
    for (const [who, page, person] of [
      ["the owner", chef, CHEF],
      ["the member", sous, SOUS],
    ]) {
      await openBox(page, person, old);
      check(`${who} sees no draft any more`, (await drafts(page)) === 0 && (await page.getByText(recipeId("draft")).count()) > 0, await drafts(page));
      check(`${who} sees public recipes as public, the rest as household only`, (await page.getByRole("img", { name: "Household only" }).count()) > 0);
      await page.goto(`${APP}/household/recipes/${recipeId("draft")}`, { waitUntil: "networkidle" });
      check(`${who} still has the note`, (await page.getByRole("textbox", { name: /note/i }).inputValue()).includes("très bon"));
    }
    await openSettings(sous, SOUS, old);
    check(
      "the member's settings show the group",
      await account(sous)
        .getByText(`@${handleOf("full")}${DOMAIN}`)
        .isVisible(),
    );
    check("two more visits send nothing twice", same((await recordsIn(home, SAVED_RECIPE, CHEF)).size, old.holds.size));
  },

  /** A member with no session, then one with a spent session, each back later. */
  async B5({ chef, sous }) {
    const old = await seedOld("wait", `Deep waiting ${stamp}`, {
      members: [
        [CHEF, "owner"],
        [SOUS, "owner"],
      ],
      recipes: [["wait", "draft"]],
      collections: [["wait", `Waiting ${stamp}`, ["wait"]]],
    });
    await openBox(sous, SOUS, old);
    await without(SOUS, async () => {
      await convert(chef, CHEF, old, handleOf("wait"));
      check("the owner is told who is not in yet", await account(chef).getByText(`Not in the group yet: ${SOUS.handle}`).isVisible());
      await checkConverted("one waiting", old, { handle: handleOf("wait"), members: { [CHEF.did]: OWNER_ROLES } });
      await openBox(sous, SOUS, old);
      check("meanwhile they see the box", (await sous.getByText(recipeId("wait")).count()) > 0);
      await sous.goto(`${APP}/household/recipes/${recipeId("wait")}`, { waitUntil: "networkidle" });
      await act(sous.getByRole("button", { name: /^Favorite/ }), sous.getByRole("button", { name: "Favorited" }));
      const { rkey } = await one("select rkey from household_recipe where household_id = $1", [old.id]);
      const reached = await until("their change", async () => (await recordsIn(await groupOf(old), SAVED_RECIPE, CHEF)).get(rkey)?.favorite);
      check("…and what they change reaches the group", reached === true);
      check("…though they are not in it", !(await membersOnHost(await groupOf(old)))[SOUS.did]);
      // Only signing in again gives Buttery a session that can ask for them.
      const back = await signIn(SOUS);
      await openBox(back, SOUS, old);
      await openSettings(back, SOUS, old);
      check("opening the household puts nobody in the group", !(await membersOnHost(await groupOf(old)))[SOUS.did]);
      await account(back).getByRole("button", { name: "Join household group" }).click();
      const roles = await until("them to join", async () => (await membersOnHost(await groupOf(old)))[SOUS.did]);
      check("joining from settings puts them in, in their own role", same(roles, OWNER_ROLES), roles);
      await account(back).getByRole("button", { name: "Join household group" }).waitFor({ state: "detached" });
      check(
        "their settings show the group, and nothing to do",
        (await account(back).getByText("Connected", { exact: true }).isVisible()) && (await convertButton(back).count()) === 0,
      );
      await back.context().close();
    });

    const spent = await seedOld("spent", `Deep spent ${stamp}`, {
      members: [
        [CHEF, "owner"],
        [SOUS, "member"],
      ],
      recipes: [["spent", "draft"]],
    });
    await expire(SOUS);
    await convert(chef, CHEF, spent, handleOf("spent"));
    check("someone whose session is spent is waiting too", await account(chef).getByText(`Not in the group yet: ${SOUS.handle}`).isVisible());
    await openBox(sous, SOUS, spent);
    check("they still see the box", (await sous.getByText(recipeId("spent")).count()) > 0);
    const back = await signIn(SOUS);
    await openBox(back, SOUS, spent);
    const roles = await until("them to join", async () => (await membersOnHost(await groupOf(spent)))[SOUS.did]);
    check("signing in at once and opening the household joins them", same(roles, ["member"]), roles);
    await back.context().close();
  },

  async B7({ sous }) {
    const old = await seedOld("mayi", `Deep may I ${stamp}`, {
      members: [
        [{ did: STRANGER.did }, "owner"],
        [SOUS, "member"],
      ],
      recipes: [["mayi", "draft"]],
    });
    const notMine = await seedOld("notmine", `Deep not mine ${stamp}`);
    const before = [await snapshot(old.id, { everything: true }), await snapshot(notMine.id, { everything: true })];
    await openSettings(sous, SOUS, old);
    check("a member has no way to convert on screen", (await convertButton(sous).count()) === 0);
    const asMember = await convertDirectly(sous, old.id, handleOf("mayi"));
    check("a member's direct call is refused", asMember.refused?.includes("permission"), asMember);
    const asOutsider = await convertDirectly(sous, notMine.id, handleOf("mayi"));
    check("an outsider's direct call is refused", asOutsider.refused?.includes("not a member"), asOutsider);
    const peek = await sous.evaluate(
      async ([id, handle]) =>
        (await import("/src/lib/api/index.ts")).checkHouseholdHandle({ householdId: id, handle, orSimilar: false }).catch((err) => ({ refused: err.message })),
      [old.id, handleOf("mayi")],
    );
    check("nor may they ask about handles for it", Boolean(peek.refused), peek);
    await checkStillOld("the member's household", old, before[0]);
    await checkStillOld("the outsider's", notMine, before[1]);
    check("no group was made", (await resolve(`${handleOf("mayi")}${DOMAIN}`)) === null);
  },

  /** Clicked twice, reloaded part-way, by two owners at once, and from a stale page. */
  async B8({ chef, sous }) {
    const both = {
      members: [
        [CHEF, "owner"],
        [SOUS, "owner"],
      ],
    };
    const everyone = { [CHEF.did]: OWNER_ROLES, [SOUS.did]: OWNER_ROLES };

    console.log("  -- a double click");
    const twice = await seedOld("twice", `Deep twice ${stamp}`, { ...both, recipes: [["twice", "draft"]] });
    await openSettings(chef, CHEF, twice);
    await pick(chef, handleOf("twice"));
    await convertButton(chef).dblclick();
    await converted(chef).waitFor();
    check("a double click shows no error", (await account(chef).getByRole("alert").count()) === 0);
    await checkConverted("double click", twice, { handle: handleOf("twice"), members: everyone });

    console.log("  -- a reload part-way, then another click");
    const reload = await seedOld("reload", `Deep reload ${stamp}`, {
      ...both,
      recipes: [
        ["reload", "draft"],
        ["reload2", "public"],
      ],
    });
    let held = await holdAfterGroup(reload);
    try {
      await openSettings(chef, CHEF, reload);
      await pick(chef, handleOf("reload"));
      await convertButton(chef).click();
      await held.reached();
      check("the button says it is working, and cannot be pressed", await account(chef).getByRole("button", { name: "Converting…" }).isDisabled());
      await audit(chef, "old settings, converting");
      await chef.reload({ waitUntil: "networkidle" });
      check(
        "reloaded, the page names the account being made",
        await account(chef)
          .getByText(`@${handleOf("reload")}${DOMAIN}`)
          .isVisible(),
      );
      await audit(chef, "old settings, an unfinished account");
      await shot(chef, "deep-unfinished");
      await convertButton(chef).click();
      await chef.waitForTimeout(1500);
    } finally {
      await held.release();
    }
    await account(chef)
      .getByText("Connected", { exact: true })
      .waitFor({ timeout: 20_000 })
      .catch(() => {});
    const afterReload = await account(chef).innerText();
    check(
      "the second click ends on the connected account, with no error",
      afterReload.includes("Connected") && (await account(chef).getByRole("alert").count()) === 0,
      afterReload,
    );
    await checkConverted("reload", reload, { handle: handleOf("reload"), members: everyone });

    console.log("  -- two owners at the same moment");
    const race = await seedOld("race", `Deep race ${stamp}`, { ...both, recipes: [["race", "draft"]] });
    held = await holdBeforeGroup(race);
    try {
      await openSettings(chef, CHEF, race);
      await openSettings(sous, SOUS, race);
      await pick(chef, handleOf("race-a"));
      await pick(sous, handleOf("race-b"));
      await convertButton(chef).click();
      await held.reached();
      await convertButton(sous).click();
      await sous.waitForTimeout(1500);
    } finally {
      await held.release();
    }
    await converted(chef).waitFor();
    await account(sous)
      .getByText("Connected", { exact: true })
      .waitFor({ timeout: 20_000 })
      .catch(() => {});
    const second = await account(sous).innerText();
    check(
      "the second owner ends on the connected account, with no error",
      second.includes(`@${handleOf("race-a")}${DOMAIN}`) && (await account(sous).getByRole("alert").count()) === 0,
      second,
    );
    await checkConverted("two owners", race, { handle: handleOf("race-a"), members: everyone });
    check("the other handle made no group", (await resolve(`${handleOf("race-b")}${DOMAIN}`)) === null);

    console.log("  -- a page that is out of date");
    const stale = await seedOld("stale", `Deep stale ${stamp}`, { ...both, recipes: [["stale", "draft"]] });
    await openSettings(sous, SOUS, stale);
    await pick(sous, handleOf("stale-b"));
    await convert(chef, CHEF, stale, handleOf("stale-a"));
    await convertButton(sous).click();
    await account(sous)
      .getByText("Connected", { exact: true })
      .waitFor({ timeout: 20_000 })
      .catch(() => {});
    const caughtUp = await account(sous).innerText();
    check(
      "a click on an out-of-date page ends on the connected account",
      caughtUp.includes(`@${handleOf("stale-a")}${DOMAIN}`) && (await account(sous).getByRole("alert").count()) === 0,
      caughtUp,
    );
    await checkConverted("out of date", stale, { handle: handleOf("stale-a"), members: everyone });
    check("the other handle made no group", (await resolve(`${handleOf("stale-b")}${DOMAIN}`)) === null);
  },

  /** Refused at the last moment, failed before the group, failed after it, and a spent session. */
  async B9({ chef, sous }) {
    const old = await seedOld("fail", `Deep fail ${stamp}`, { recipes: [["fail", "full"]], collections: [["fail", `Fail ${stamp}`, ["fail"]]] });
    const rival = await seedOld("rival", `Deep rival ${stamp}`);
    const before = await snapshot(old.id, { everything: true });

    console.log("  -- taken between the check and the click");
    await openSettings(chef, CHEF, old);
    await pick(chef, handleOf("fail"));
    await db.query("update household set group_handle = $2 where id = $1", [rival.id, `${handleOf("fail")}${DOMAIN}`]);
    await convertButton(chef).click();
    await account(chef).getByRole("alert").waitFor();
    const alert = await account(chef).getByRole("alert").innerText();
    check("the page says the handle was just taken", alert.includes("just took that handle"), alert);
    check(
      "the handle stays in the field, marked, with focus",
      (await handleField(chef).inputValue()) === handleOf("fail") && (await handleField(chef).getAttribute("aria-invalid")) === "true",
    );
    await audit(chef, "old settings, refused at submit");
    await shot(chef, "deep-taken");
    await checkStillOld("taken at submit", old, before);
    await handleField(chef).fill(handleOf("fail2"));
    await available(chef);
    check("picking another takes the error away", (await account(chef).getByRole("alert").count()) === 0);

    console.log("  -- a failure before the group is asked for");
    let held = await holdBeforeGroup(old);
    try {
      await convertButton(chef).click();
      await held.reached();
      await held.cancel();
      await account(chef).getByRole("alert").waitFor();
    } finally {
      await held.release();
    }
    const early = await account(chef).getByRole("alert").innerText();
    check("the error is one a person can read", !/statement|canceling|sql|query/i.test(early), early);
    await checkStillOld("failed before the group", old, before);
    check("no group was made", (await resolve(`${handleOf("fail2")}${DOMAIN}`)) === null);

    console.log("  -- a failure after the group is made");
    held = await holdAfterGroup(old);
    try {
      await convertButton(chef).click();
      await held.reached();
      await held.cancel();
      await account(chef).getByRole("alert").waitFor();
    } finally {
      await held.release();
    }
    const half = await resolve(`${handleOf("fail2")}${DOMAIN}`);
    const kept = await groupOf(old);
    check("the host has the group, Postgres only its handle", half !== null && !kept.group_did && kept.group_handle === `${handleOf("fail2")}${DOMAIN}`, kept);
    await account(chef).getByText("is already created. Finish converting").waitFor();
    check("the page says the account exists and converting finishes it", (await convertButton(chef).isVisible()) && (await handleField(chef).count()) === 0);
    await audit(chef, "old settings, failed part-way");
    await shot(chef, "deep-failed");
    await openBox(chef, CHEF, old);
    check("the household still works, with its drafts", (await chef.getByText(recipeId("fail")).count()) > 0 && (await drafts(chef)) > 0);

    console.log("  -- the retry");
    await openSettings(chef, CHEF, old);
    await act(convertButton(chef), converted(chef));
    const home = await checkConverted("retry", old, { handle: handleOf("fail2"), members: { [CHEF.did]: OWNER_ROLES } });
    check("it is the same group, not a second", home.group_did === half, home);

    console.log("  -- the page never hears back");
    const lost = await seedOld("lost", `Deep lost ${stamp}`, { recipes: [["lost", "draft"]] });
    const beforeLost = await snapshot(lost.id, { everything: true });
    const calls = "**/_serverFn/**";
    const onPost = (work) => (route) => (route.request().method() === "POST" ? work(route) : route.fallback());
    await openSettings(chef, CHEF, lost);
    await pick(chef, handleOf("lost"));
    const cut = onPost((route) => route.abort());
    await chef.route(calls, cut);
    await convertButton(chef).click();
    await account(chef).getByRole("alert").waitFor();
    console.log(`     (says: ${await account(chef).getByRole("alert").innerText()})`);
    check(
      "cut off before Buttery heard: the form is still there to try again",
      (await handleField(chef).inputValue()) === handleOf("lost") && (await convertButton(chef).isEnabled()),
    );
    await checkStillOld("cut off", lost, beforeLost);
    await chef.unroute(calls, cut);
    const deaf = onPost(async (route) => {
      await route.fetch();
      await route.abort();
    });
    await chef.route(calls, deaf);
    await convertButton(chef).click();
    await account(chef).getByText("Connected", { exact: true }).waitFor();
    await chef.unroute(calls, deaf);
    check("cut off after Buttery did it: the page finds out, with no error", (await account(chef).getByRole("alert").count()) === 0);
    await checkConverted("answer lost", lost, { handle: handleOf("lost"), members: { [CHEF.did]: OWNER_ROLES } });

    console.log("  -- started by an owner whose session is then gone");
    const theirs = await seedOld("handed", `Deep handed ${stamp}`, {
      members: [
        [CHEF, "owner"],
        [SOUS, "owner"],
      ],
      recipes: [["handed", "draft"]],
    });
    held = await holdAfterGroup(theirs);
    try {
      await openSettings(sous, SOUS, theirs);
      await pick(sous, handleOf("handed"));
      await convertButton(sous).click();
      await held.reached();
      await held.cancel();
      await account(sous).getByRole("alert").waitFor();
    } finally {
      await held.release();
    }
    await openSettings(chef, CHEF, theirs);
    await without(SOUS, async () => {
      await convertButton(chef).click();
      await account(chef).getByRole("alert").waitFor();
      const told = await account(chef).getByRole("alert").innerText();
      check("the other owner is told who can finish it", told.includes("Another owner started") && !told.includes("did:"), told);
    });
    await act(convertButton(chef), converted(chef));
    await checkConverted("handed over", theirs, { handle: handleOf("handed"), by: SOUS, members: { [CHEF.did]: OWNER_ROLES, [SOUS.did]: OWNER_ROLES } });

    console.log("  -- the owner's own session is spent");
    const tired = await seedOld("tired", `Deep tired ${stamp}`, { recipes: [["tired", "draft"]] });
    const beforeTired = await snapshot(tired.id, { everything: true });
    await openSettings(chef, CHEF, tired);
    await pick(chef, handleOf("tired"));
    await expire(CHEF);
    await act(convertButton(chef), chef.getByRole("heading", { name: "Buttery needs new permissions" }));
    await audit(chef, "convert, asked to reconnect");
    await checkStillOld("spent session", tired, beforeTired);
    await chef.getByRole("button", { name: "Reconnect account" }).click();
    await passPds(chef, CHEF);
    await chef.waitForURL(/\/settings\/household/);
    await chef.waitForLoadState("networkidle");
    await title(chef, tired.name).waitFor();
    check("reconnecting comes back to the same household, handle kept", (await handleField(chef).inputValue()) === handleOf("tired"), await handleField(chef).inputValue());
    await available(chef);
    await act(convertButton(chef), converted(chef));
    await checkConverted("after reconnecting", tired, { handle: handleOf("tired"), members: { [CHEF.did]: OWNER_ROLES } });
  },

  /** Twins, one converted by the operator's command and one in settings. And one started here, finished there. */
  async B10({ chef }) {
    const shape = (key) => ({
      members: [
        [CHEF, "owner"],
        [SOUS, "member"],
      ],
      recipes: [
        [`${key}a`, "full", { favorite: true }, "Same note"],
        [`${key}b`, "public"],
      ],
      collections: [[key, `Twin list ${stamp}`, [`${key}b`, `${key}a`]]],
    });
    const byScript = await seedOld("twins", `Deep twin s ${stamp}`, shape("tws"));
    const byScreen = await seedOld("twinc", `Deep twin c ${stamp}`, shape("twc"));
    const ran = await migrate(byScript);
    check("the command succeeds", ran.code === 0, ran);
    await convert(chef, CHEF, byScreen);
    const members = { [CHEF.did]: OWNER_ROLES, [SOUS.did]: ["member"] };
    const script = await checkConverted("by the command", byScript, { handle: `deep-twin-s-${stamp}`, members });
    const screen = await checkConverted("from settings", byScreen, { handle: `deep-twin-c-${stamp}`, members });
    /** All that the two should share, with what must differ taken out. */
    const portrait = async (home, old, key) => {
      const plain = (value) =>
        JSON.stringify(value, (name, held) => (["createdAt", "updatedAt", "addedAt", "indexedAt", "savedRecipe", "cid", "rev"].includes(name) ? undefined : held))
          .replaceAll(home.group_did, "<group>")
          .replaceAll(home.group_handle, "<handle>")
          .replaceAll(old.name, "<name>")
          .replaceAll(old.id, "<id>")
          .replaceAll(recipeId(key), recipeId("tw"))
          .replaceAll(`-${key}`, "-tw");
      const about = async (space) =>
        (await askHost(CHEF, "org.atgrp.internal.listSpaceRecords", { group: home.group_did, space: `at:space/${home.group_did}/${space}/self` })).body;
      const values = (body) => sorted((body.records ?? []).map((r) => plain(r.value ?? r.record)));
      return {
        group: { state: home.state, by: home.authorized_by_did, host: home.host },
        meta: values(await about("org.atgrp.meta")),
        members: values(await about("org.atgrp.members")),
        recipes: sorted([...(await recordsIn(home, SAVED_RECIPE, CHEF)).values()].map(plain)),
        collections: sorted([...(await recordsIn(home, COLLECTION, CHEF)).values()].map(plain)),
      };
    };
    const [one_, other] = [await portrait(script, byScript, "tws"), await portrait(screen, byScreen, "twc")];
    for (const part of Object.keys(one_)) check(`the twins have the same ${part}`, same(one_[part], other[part]) && JSON.stringify(one_[part]) !== "[]", [one_[part], other[part]]);

    const half = await seedOld("halfway", `Deep halfway ${stamp}`, { recipes: [["halfway", "draft"]] });
    const held = await holdAfterGroup(half);
    try {
      await openSettings(chef, CHEF, half);
      await pick(chef, handleOf("halfway"));
      await convertButton(chef).click();
      await held.reached();
      await held.cancel();
      await account(chef).getByRole("alert").waitFor();
    } finally {
      await held.release();
    }
    const finished = await migrate(half);
    check("the command finishes what settings left half done", finished.code === 0 && finished.out.includes("found the unfinished"), finished);
    await checkConverted("half done", half, { handle: handleOf("halfway"), members: { [CHEF.did]: OWNER_ROLES } });
  },

  /** Life after: saves, edits, notes, collections, invites, roles, removal, publishing state. */
  async B11({ chef, sous }) {
    const old = await seedOld("after", `Deep after ${stamp}`, {
      recipes: [
        ["after", "draft"],
        ["gone", "public"],
      ],
      collections: [["after", `After ${stamp}`, ["gone", "after"]]],
    });
    // An invite made while it was old must work once it is not.
    await openSettings(chef, CHEF, old);
    await chef.getByRole("radio", { name: /Shareable link/ }).check({ force: true });
    await chef.getByRole("button", { name: "Create invite" }).click();
    await chef.getByText("Invite link", { exact: true }).waitFor();
    const link = await chef.locator("input[readonly]").inputValue();
    await convert(chef, CHEF, old, handleOf("after"));

    console.log("  -- a recipe saved the moment it is converted");
    const NEW = `Deep new soup ${stamp}`;
    await chef.goto(`${APP}/household/recipes/new`, { waitUntil: "networkidle" });
    await chef.locator("#f-name").fill(NEW);
    const lists = chef.locator("textarea:not(#f-text)");
    await lists.nth(0).fill("water");
    await lists.nth(1).fill("Boil.");
    await chef.locator("#f-attr").selectOption("person");
    await chef.getByPlaceholder("Deb Perelman").fill("Gran");
    await chef.getByRole("button", { name: `Save to ${old.name}` }).click();
    await title(chef, NEW).waitFor();
    const made = await until("the new recipe", () => one("select id from recipe where name = $1", [NEW]));
    alsoUnseed({ recipes: [made.id] });
    old.holds.set(made.id, (r) => r.recipe?.name === NEW && r.addedBy === CHEF.did);
    const home = await checkConverted("new recipe", old, { handle: handleOf("after"), members: { [CHEF.did]: OWNER_ROLES } });

    console.log("  -- edits");
    const inSpace = async (id) => {
      const row = await one("select rkey, publish_state from household_recipe where household_id = $1 and recipe_id = $2", [old.id, id]);
      return (await recordsIn(home, SAVED_RECIPE, CHEF)).get(row.rkey);
    };
    const keyBefore = await one("select rkey from household_recipe where household_id = $1 and recipe_id = $2", [old.id, recipeId("after")]);
    await chef.goto(`${APP}/household/recipes/${recipeId("after")}/edit`, { waitUntil: "networkidle" });
    await chef.locator("#f-name").fill(`Edited ${stamp}`);
    if ((await chef.locator("#f-attr").inputValue()) !== "person") await chef.locator("#f-attr").selectOption("person");
    await chef.getByPlaceholder("Deb Perelman").fill("Gran");
    await act(chef.getByRole("button", { name: "Save changes" }), title(chef, `Edited ${stamp}`));
    const edited = await until("the edit", async () => (await inSpace(recipeId("after")))?.recipe?.name === `Edited ${stamp}`);
    const keyAfter = await one("select rkey from household_recipe where household_id = $1 and recipe_id = $2", [old.id, recipeId("after")]);
    check("an edit to a recipe from before reaches the group under the same key", edited && same(keyBefore, keyAfter));
    old.holds.set(recipeId("after"), (r) => r.recipe?.name === `Edited ${stamp}` && r.note === "Kept warm");
    const note = chef.getByRole("textbox", { name: /note/i });
    await note.fill("Kept warm");
    await note.blur();
    await until("the note", async () => (await inSpace(recipeId("after")))?.note === "Kept warm");

    console.log("  -- the old invite, and what the new member does");
    await sous.goto(link, { waitUntil: "networkidle" });
    await sous.getByRole("button", { name: "Accept invite" }).click();
    await sous.waitForURL(`${APP}/household`);
    check("an invite from before converting lets someone in", same((await membersOnHost(home))[SOUS.did], ["member"]), await membersOnHost(home));
    await sous.goto(`${APP}/household/recipes/${recipeId("gone")}`, { waitUntil: "networkidle" });
    await sous.getByRole("button", { name: "Remove", exact: true }).click();
    await sous.getByRole("dialog").getByRole("button", { name: "Remove", exact: true }).click();
    await until("the row to go", async () => !(await one("select 1 from household_recipe where household_id = $1 and recipe_id = $2", [old.id, recipeId("gone")])));
    await until("the delete", async () => !(await one("select 1 from household_space_pending_delete where household_id = $1", [old.id])));
    old.holds.delete(recipeId("gone"));
    await checkBox("a recipe from before is taken out", old, home);

    console.log("  -- a new collection, a role, a removal");
    await openBox(sous, SOUS, old);
    const show = sous.getByRole("button", { name: "Show collections" });
    if (await show.isVisible()) await show.click();
    await sous.getByRole("button", { name: "New collection" }).click();
    await sous.getByLabel("Name the new collection").fill(`Fresh ${stamp}`);
    await sous.getByLabel("Name the new collection").press("Enter");
    await until("the collection", () => one("select 1 from recipe_collection where household_id = $1 and name = $2", [old.id, `Fresh ${stamp}`]));
    await checkBox("a new collection", old, home);
    await openSettings(chef, CHEF, old);
    await act(chef.getByRole("button", { name: "Make owner" }), chef.getByRole("button", { name: "Make member" }));
    check("a promotion reaches the host", same((await membersOnHost(home))[SOUS.did], OWNER_ROLES));
    await chef.getByRole("button", { name: "Remove", exact: true }).click();
    await chef
      .getByRole("dialog")
      .getByRole("button", { name: /Remove/ })
      .click();
    await until("them to go", async () => !(await membersOnHost(home))[SOUS.did]);
    check("a removal reaches the host", true);
    const denied = await askHost(SOUS, "org.atgrp.internal.listSpaceRecords", { ...spaceOf(home), collection: SAVED_RECIPE });
    check("the removed person cannot read the box there", denied.status !== 200, denied.status);
    await invite(chef, sous);
    check("a new invite works too", same((await membersOnHost(home))[SOUS.did], ["member"]));

    console.log("  -- rename, and delete");
    await openSettings(chef, CHEF, old);
    await chef.getByRole("button", { name: "Rename" }).click();
    await chef.getByLabel("Household name", { exact: true }).fill(`Deep renamed ${stamp}`);
    await act(chef.getByRole("button", { name: "Save" }), title(chef, `Deep renamed ${stamp}`));
    const group = await askHost(CHEF, "org.atgrp.internal.getGroup", { group: home.group_did });
    check(
      "a rename reaches the host, and keeps the handle",
      JSON.stringify(group.body).includes(`Deep renamed ${stamp}`) && (await groupOf(old)).group_handle === home.group_handle,
      group.body,
    );
    await chef.getByRole("button", { name: "Delete household" }).click();
    await chef.getByRole("dialog").getByRole("button", { name: "Delete household" }).click();
    await until("it to go", async () => (await one("select deleted_at from household where id = $1", [old.id])).deleted_at);
    const signedOut = await until("the sign-out", async () => !(await one("select 1 from atproto_oauth_session where key = $1", [home.group_did]))).catch(() => false);
    check("deleting signs Buttery out of the group", signedOut);
  },

  /** What handle each kind of name is offered; two of one owner's, one after the other. */
  async names({ chef }) {
    const family = "👨‍👩‍👧‍👦";
    const cases = [
      ["emoji", "🍲🥖🍷", /^household(-\w+)?$/],
      ["japanese", "山田家の台所", /^household(-\w+)?$/],
      ["accents", `Zoë’s Çafé & Crêpes`, /^zoes-cafe-and-crepes(-\w+)?$/],
      ["long", "Grandmother Rosalind’s Extraordinarily Long Sunday Kitchen Tables".slice(0, 64), /^grandmother-rosalinds(-\w+)?$/],
      ["hyphens", "--- 42 ---", /^42(-\w+)?$/],
      ["families", family.repeat(64), /^household(-\w+)?$/],
      ["ancient", `${"Very ".repeat(30)}old`, /^very-very-very-very-very-very(-\w+)?$/],
    ];
    for (const [key, name, expected] of cases) {
      const old = await seedOld(key, name, { recipes: [[key, "draft"]] });
      await openSettings(chef, CHEF, old);
      await available(chef).catch(() =>
        account(chef)
          .getByText(/^Available\. /)
          .waitFor(),
      );
      const offered = await handleField(chef).inputValue();
      check(`"${name.slice(0, 24)}" is offered @${offered}`, expected.test(offered) && offered.length <= 63, offered);
      await act(convertButton(chef), converted(chef).or(account(chef).getByRole("alert")));
      const refused = (await account(chef).getByRole("alert").count()) ? await account(chef).getByRole("alert").innerText() : null;
      check("…and is converted under it", refused === null, refused);
      if (refused) continue;
      const home = await checkConverted(key, old, { handle: offered, members: { [CHEF.did]: OWNER_ROLES } });
      const stored = await one("select name from household where id = $1", [old.id]);
      check(`${key}: the household keeps its own name`, stored.name === name && home.name === name, stored);
      const group = (await askHost(CHEF, "org.atgrp.internal.getGroup", { group: home.group_did })).body;
      if (name.length <= 64) check(`${key}: the group has that name`, JSON.stringify(group).includes(name), group);
    }
    const odd = await one("select count(*)::int as n from household h join household_group g on g.household_id = h.id where h.id = any($1)", [
      cases.map(([key]) => householdId(key)),
    ]);
    check("each of one owner's households got its own group", odd.n === cases.length, odd);
  },

  /** Someone in an old household and a new one. */
  async mixed({ chef, sous }) {
    const old = await seedOld("mixed", `Deep mixed old ${stamp}`, {
      members: [
        [CHEF, "owner"],
        [SOUS, "member"],
      ],
      recipes: [["mixed", "draft"]],
    });
    await openBox(chef, CHEF, old);
    await chef.goto(`${APP}/settings/household`, { waitUntil: "networkidle" });
    const newer = `Deep mixed new ${stamp}`;
    await makeHousehold(chef, newer);
    const fresh = await householdNamed(newer);
    alsoUnseed({ households: [fresh.id] });
    made.push(fresh.id);
    check("the new one has a group", fresh.state === "active", fresh);
    await openSettings(chef, CHEF, old);
    check("the old one still offers to convert", await convertButton(chef).isVisible());
    await openBox(chef, CHEF, old);
    check("…and still shows its drafts", (await drafts(chef)) > 0);
    await convert(chef, CHEF, old, handleOf("mixed"));
    const home = await checkConverted("old beside new", old, { handle: handleOf("mixed"), members: { [CHEF.did]: OWNER_ROLES, [SOUS.did]: ["member"] } });
    check("the two have different groups", home.group_did !== fresh.group_did);
    // It may hold what its owner has published, which every household of theirs gets.
    const { rows: boxed } = await db.query("select recipe_id, rkey from household_recipe where household_id = $1", [fresh.id]);
    const inFresh = await recordsIn(fresh, SAVED_RECIPE, CHEF);
    check(
      "nothing of the old one's went into the new one",
      !boxed.some((row) => row.recipe_id === recipeId("mixed")) &&
        !JSON.stringify([...inFresh.values()]).includes(recipeId("mixed")) &&
        same(sorted(inFresh.keys()), sorted(boxed.map((row) => row.rkey))),
      { boxed, inFresh: [...inFresh.keys()] },
    );
    check("nobody was added to the new one", same(Object.keys(await membersOnHost(fresh)), [CHEF.did]));
    await sous.goto(`${APP}/household`, { waitUntil: "networkidle" });
    const mine = JSON.stringify(await groupsOf(SOUS));
    check("the member is in the converted group only", mine.includes(home.group_did) && !mine.includes(fresh.group_did));
  },
};

await run(async () => {
  try {
    const pages = { chef: await signIn(CHEF), sous: await signIn(SOUS) };
    for (const [name, scenario] of Object.entries(scenarios)) {
      if (only && !only.includes(name)) continue;
      console.log(`\n== ${name} ==`);
      await scenario(pages);
    }
  } finally {
    const { rows } = await db.query("select g.group_did from household_group g where household_id like $1 or household_id = any($2)", [`%${stamp}%`, made]);
    const groups = new Set(rows.map((row) => row.group_did));
    const left = await unseedAll();
    check("every seeded row is gone again", left === 0, left);
    const stay = await deleteGroups(groups);
    check("…and so is every group", stay.length === 0, stay);
    console.log(`\n== accessibility findings (not counted) ==\n${[...new Set(findings)].join("\n") || "none"}`);
  }
});
