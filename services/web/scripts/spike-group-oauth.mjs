/* global process, console, fetch, URL, URLSearchParams */
// Milestone 0 spike, part 2 (docs/plans/2026-12-12-spaces-and-drafts.md §8/§9):
// the same round trip as scripts/dev/spike-group-host.mjs, but the way the APP
// will do it — through @atproto/oauth-client-node, with OAuth-scoped personal
// sessions (no passwords held by the app) and a console-less group sign-in.
// Local stack only. Throwaway evidence; the results doc quotes its output.
//
//   node services/web/scripts/spike-group-oauth.mjs
//
// A headless browser types the LOCAL test accounts' passwords into the dev
// PDS's own sign-in page, exactly as a person would.
import { createRequire } from "node:module";
import { NodeOAuthClient } from "@atproto/oauth-client-node";
import { requestLocalLock } from "@atproto/oauth-client";
import { atprotoLoopbackClientMetadata } from "@atproto/oauth-types";

const { chromium } = createRequire(import.meta.url)("playwright");

const PDS = "http://localhost:2583";
const PLC = "http://localhost:2582";
const HOST = "http://localhost:2600";
const REDIRECT = "http://127.0.0.1:3000/api/auth/atproto/callback";
const SPACE_TYPE = "recipes.buttery.household";

const HOST_METHODS = ["org.atgrp.internal.createGroup", "org.atgrp.internal.approveAuthorization", "org.atgrp.internal.getGroup", "org.atgrp.requestJoin", "org.atgrp.leaveGroup"];
const PERSONAL_SCOPE = ["atproto", "repo:exchange.recipe.recipe", "repo:exchange.recipe.collection", "blob:image/*", ...HOST_METHODS.map((m) => `rpc:${m}?aud=*`)].join(" ");
const GROUP_SCOPE = ["atproto", `space:${SPACE_TYPE}`, `space:${SPACE_TYPE}?manage=create&manage=update&manage=delete`, "blob:image/*", "include:org.atgrp.authManageAdmin"].join(
  " ",
);
const UNION = [...new Set(`${PERSONAL_SCOPE} ${GROUP_SCOPE}`.split(" "))].join(" ");

const log = (label, value) => console.log(`\n### ${label}\n${typeof value === "string" ? value : JSON.stringify(value, null, 2)}`);
const memory = () => {
  const kept = new Map();
  return { kept, get: (k) => Promise.resolve(kept.get(k)), set: (k, v) => Promise.resolve(void kept.set(k, v)), del: (k) => Promise.resolve(void kept.delete(k)) };
};
const sessions = memory();
const oauth = new NodeOAuthClient({
  clientMetadata: atprotoLoopbackClientMetadata(`http://localhost?redirect_uri=${encodeURIComponent(REDIRECT)}&scope=${encodeURIComponent(UNION)}`),
  handleResolver: PDS,
  plcDirectoryUrl: PLC,
  allowHttp: true,
  requestLock: requestLocalLock,
  stateStore: memory(),
  sessionStore: sessions,
});

const browser = await chromium.launch();
async function signIn(handle, password) {
  const url = await oauth.authorize(handle, { scope: PERSONAL_SCOPE });
  const page = await (await browser.newContext()).newPage();
  let callback;
  page.on("request", (req) => {
    if (!callback && req.url().startsWith(REDIRECT) && req.url().includes("code=")) callback = new URL(req.url());
  });
  await page.goto(url.toString());
  await page.locator('input[type="password"]').fill(password);
  await page.locator('input[type="password"]').press("Enter");
  // Consent page: capture what it says, then accept.
  const accept = page.getByRole("button", { name: /authorize|accept|allow/i }).first();
  await accept.waitFor({ timeout: 15000 });
  const consent = (await page.locator("body").innerText()).replace(/\n{2,}/g, "\n");
  await accept.click();
  for (let i = 0; i < 100 && !callback; i++) await page.waitForTimeout(100);
  if (!callback) throw new Error(`no callback for ${handle}; page says: ${(await page.locator("body").innerText()).slice(0, 500)}`);
  const { session } = await oauth.callback(callback.searchParams);
  await page.context().close();
  return { session, consent };
}

const hostDid = (await (await fetch(`${HOST}/xrpc/com.atproto.server.describeServer`)).json()).did;

/** Call a host method as a person: service auth minted by their PDS for their OAuth session. */
async function asPerson(session, method, lxm, body, params) {
  const sa = await session.fetchHandler(`/xrpc/com.atproto.server.getServiceAuth?aud=${encodeURIComponent(hostDid)}&lxm=${lxm}`);
  const saBody = await sa.json();
  if (!sa.ok || !saBody.token) return { status: sa.status, body: saBody, stage: "getServiceAuth" };
  const res = await fetch(`${HOST}/xrpc/${lxm}${params ? `?${new URLSearchParams(params)}` : ""}`, {
    method,
    headers: { authorization: `Bearer ${saBody.token}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

try {
  console.log("========== 1. personal sign-in with the new scope (released client + released PDS) ==========");
  const chef = await signIn("chef.test", "devpw-chef-000");
  log("PDS consent page for the personal scope", chef.consent);
  log("chef token scope", (await chef.session.getTokenInfo()).scope);

  console.log("\n========== 2. createGroup with service auth from an OAUTH session ==========");
  const label = `h${Date.now().toString(36)}`;
  const made = await asPerson(chef.session, "POST", "org.atgrp.internal.createGroup", {
    handle: `${label}.household.test`,
    displayName: "OAuth Spike",
    joinPolicy: "approval",
    metaPublicRead: false,
  });
  log("createGroup", made);
  const group = made.body.did;

  console.log("\n========== 2b. the same call PROXIED through the PDS (atproto-proxy) ==========");
  const proxied = await chef.session.fetchHandler(`/xrpc/org.atgrp.internal.getGroup?group=${encodeURIComponent(group)}`, { headers: { "atproto-proxy": `${hostDid}#atgrp` } });
  log("getGroup via atproto-proxy", { status: proxied.status, body: (await proxied.text()).slice(0, 400) });

  console.log("\n========== 3. sign in as the group WITHOUT the console ==========");
  const authorizeUrl = await oauth.authorize(group, { scope: GROUP_SCOPE });
  log("authorize url", authorizeUrl.toString());
  const requestUri = authorizeUrl.searchParams.get("request_uri");
  // What a browser would be shown: the host redirects to its console.
  const wouldRedirect = await fetch(authorizeUrl, { redirect: "manual" });
  log("GET /oauth/authorize (what the browser would get)", { status: wouldRedirect.status, location: wouldRedirect.headers.get("location") });
  const approved = await asPerson(chef.session, "POST", "org.atgrp.internal.approveAuthorization", { requestUri, group });
  log("approveAuthorization (service auth as chef)", approved);
  const redirectUrl = new URL(approved.body.redirectUrl);
  const { session: groupSession } = await oauth.callback(redirectUrl.searchParams);
  log("group session", { sub: groupSession.did, scope: (await groupSession.getTokenInfo()).scope, storedKeys: [...sessions.kept.keys()] });

  console.log("\n========== 4. write as the group through the OAuth client's session ==========");
  const call = async (method, nsid, input, params) => {
    const res = await groupSession.fetchHandler(`/xrpc/${nsid}${params ? `?${new URLSearchParams(params)}` : ""}`, {
      method,
      headers: input ? { "content-type": "application/json" } : {},
      body: input ? JSON.stringify(input) : undefined,
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
  const policy = {
    $type: "org.atgrp.policy",
    publicRead: false,
    grants: ["member", "admin"].map((role) => ({ role, read: true, write: false, permissions: [`space:${SPACE_TYPE}?collection=*`] })),
  };
  const space = await call("POST", "com.atproto.space.createSpace", { spaceType: SPACE_TYPE, skey: "self", policy });
  log("createSpace", space);
  const spaceRef = space.body.space;
  log(
    "putRecord",
    await call("POST", "com.atproto.space.putRecord", {
      space: spaceRef,
      repo: group,
      collection: "recipes.buttery.savedRecipe",
      rkey: "3kspikespike2",
      record: {
        $type: "recipes.buttery.savedRecipe",
        recipe: { name: "x", ingredients: ["a"], instructions: ["b"] },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    }),
  );

  console.log("\n========== 5. restore from the store and force a refresh ==========");
  const restored = await oauth.restore(group, true);
  log("restored + refreshed", { sub: restored.did, expires: (await restored.getTokenInfo()).expiresAt });
  const again = await restored.fetchHandler(
    `/xrpc/com.atproto.space.listRecords?${new URLSearchParams({ space: spaceRef, repo: group, collection: "recipes.buttery.savedRecipe" })}`,
  );
  log("listRecords after refresh", { status: again.status, count: (await again.json()).records.length });

  console.log("\n========== 6. second member joins with their own OAuth session ==========");
  const sous = await signIn("sous.test", "devpw-sous-000");
  log("sous requestJoin", await asPerson(sous.session, "POST", "org.atgrp.requestJoin", { group }));
  log(
    "membership as the group",
    await call("POST", "com.atproto.space.putRecord", {
      space: `at:space/${group}/org.atgrp.members/self`,
      repo: group,
      collection: "org.atgrp.membership",
      rkey: sous.session.did,
      record: { $type: "org.atgrp.membership", roles: ["member"], createdAt: new Date().toISOString() },
    }),
  );
  log("sous leaveGroup", await asPerson(sous.session, "POST", "org.atgrp.leaveGroup", { group }));

  console.log("\n========== 7. public publish still works with the widened personal scope ==========");
  const pub = await chef.session.fetchHandler("/xrpc/com.atproto.repo.createRecord", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      repo: chef.session.did,
      collection: "exchange.recipe.recipe",
      record: {
        $type: "exchange.recipe.recipe",
        name: "Spike public",
        text: "t",
        ingredients: ["a"],
        instructions: ["b"],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    }),
  });
  log("createRecord exchange.recipe.recipe", { status: pub.status, body: await pub.json() });

  await groupSession.signOut();
  console.log("\nSPIKE 2 DONE");
} finally {
  await browser.close();
}
