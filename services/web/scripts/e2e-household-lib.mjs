/* global process, console, fetch, URL, URLSearchParams */
// What the household end-to-end checks share: the local accounts, asking the group
// host and Postgres directly, and driving the app in a browser. LOCAL STACK ONLY.
//
// The host is asked with service auth from the local test accounts' passwords, so a
// PASS does not depend on the OAuth sessions under test.
import { createRequire } from "node:module";
import pg from "pg";

const { chromium } = createRequire(import.meta.url)("playwright");
process.loadEnvFile(new URL("../.env", import.meta.url));

export const APP = "http://127.0.0.1:3000";
export const PDS = "http://localhost:2583";
export const HOST = process.env.GROUP_HOST_URL ?? "http://localhost:2600";
export const CHEF = { handle: "chef.test", password: "devpw-chef-000" };
export const SOUS = { handle: "sous.test", password: "devpw-sous-000" };

const shots = process.argv.find((a) => a.startsWith("--shots="))?.slice("--shots=".length);

export const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
export const one = async (sql, args) => (await db.query(sql, args)).rows[0];

let failures = 0;
export function check(label, ok, detail) {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${ok ? "" : `\n      got: ${JSON.stringify(detail)}`}`);
}
export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// --- asking the host ------------------------------------------------------

export const xrpc = async (base, nsid, { params, body, token } = {}) => {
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
export async function askHost(person, nsid, params) {
  const { body } = await xrpc(PDS, "com.atproto.server.getServiceAuth", { params: { aud: hostDid, lxm: nsid }, token: person.jwt });
  return xrpc(HOST, nsid, { params, token: body.token });
}
export const householdNamed = (name) => one("select h.id, h.deleted_at, g.* from household h left join household_group g on g.household_id = h.id where h.name = $1", [name]);

/** A household's group and space, as the host's space methods take them. */
export const spaceOf = (h) => ({ group: h.group_did, space: `at:space/${h.group_did}/recipes.buttery.household/self` });

// --- driving the app ------------------------------------------------------

export const browser = await chromium.launch();

/** Type a local test password into the local PDS's own page, and consent. */
export async function passPds(page, person) {
  await page.waitForURL((url) => url.href.startsWith(PDS));
  await page.locator('input[type="password"]').fill(person.password);
  await page.locator('input[type="password"]').press("Enter");
  await page
    .getByRole("button", { name: /authorize|accept|allow/i })
    .first()
    .click();
}
export async function signIn(person) {
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${APP}/login`, { waitUntil: "networkidle" });
  await page.getByLabel("Internet Handle").fill(person.handle);
  await page.getByRole("button", { name: "Sign in with atproto" }).click();
  await passPds(page, person);
  await page.waitForURL(/\/(household|households\/switch|onboarding)$/);
  await page.waitForLoadState("networkidle");
  return page;
}
export const section = (page, title) => page.locator('[data-slot="card"]').filter({ has: page.getByRole("heading", { name: title }) });
export const shot = (page, name) => shots && page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });

/** Click, and wait for the page to say so. */
export async function act(button, settled) {
  await button.click();
  await settled.waitFor({ timeout: 20_000 });
}

/** Run the steps, then report. A step that throws ends the run as a failure, with what each page showed. */
export async function run(steps) {
  try {
    await steps();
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
}
