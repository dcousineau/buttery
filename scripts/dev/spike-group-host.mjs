// Milestone 0 spike (docs/plans/2026-12-12-spaces-and-drafts.md §8): proves the
// household round trip against the LOCAL stack only — dev PDS (:2583), PLC
// (:2582) and group host (:2600). Throwaway evidence, not app code; the results
// doc quotes its output. Never point it at a real network.
//
//   node scripts/dev/spike-group-host.mjs
//
// Needs `pnpm atproto:dev-env` and `docker compose up group-host` running.

import { createHash, randomBytes, webcrypto } from "node:crypto";

const PDS = process.env.PDS_URL ?? "http://localhost:2583";
const HOST = process.env.GROUP_HOST_URL ?? "http://localhost:2600";
const SPACE_TYPE = "recipes.buttery.household";
const SAVED = "recipes.buttery.savedRecipe";
const COLLECTION = "recipes.buttery.collection";

const b64u = (buf) => Buffer.from(buf).toString("base64url");
const log = (label, value) => console.log(`\n### ${label}\n${typeof value === "string" ? value : JSON.stringify(value, null, 2)}`);
const step = (n, title) => console.log(`\n\n========== ${n}. ${title} ==========`);

async function json(res) {
  const text = await res.text();
  let body;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: res.status, ok: res.ok, body, headers: res.headers };
}

// ── People: password sessions at the dev PDS, used only for service auth ─────
async function person(handle, password, email) {
  let r = await json(
    await fetch(`${PDS}/xrpc/com.atproto.server.createSession`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ identifier: handle, password }),
    }),
  );
  if (!r.ok) {
    r = await json(
      await fetch(`${PDS}/xrpc/com.atproto.server.createAccount`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ handle, password, email }),
      }),
    );
    if (!r.ok) throw new Error(`createAccount ${handle}: ${JSON.stringify(r.body)}`);
  }
  return { handle, did: r.body.did, accessJwt: r.body.accessJwt };
}

async function serviceAuth(who, aud, lxm) {
  const r = await json(
    await fetch(`${PDS}/xrpc/com.atproto.server.getServiceAuth?aud=${encodeURIComponent(aud)}&lxm=${lxm}`, {
      headers: { authorization: `Bearer ${who.accessJwt}` },
    }),
  );
  if (!r.ok) throw new Error(`getServiceAuth ${lxm}: ${JSON.stringify(r.body)}`);
  return r.body.token;
}

// ── DPoP (ES256), as an OAuth client makes proofs ────────────────────────────
async function dpopKey() {
  const pair = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const { kty, crv, x, y } = await webcrypto.subtle.exportKey("jwk", pair.publicKey);
  return { pair, jwk: { kty, crv, x, y } };
}

async function proof(key, method, url, { nonce, accessToken } = {}) {
  const u = new URL(url);
  const header = { alg: "ES256", typ: "dpop+jwt", jwk: key.jwk };
  const payload = {
    jti: b64u(randomBytes(16)),
    htm: method,
    htu: `${u.origin}${u.pathname}`,
    iat: Math.floor(Date.now() / 1000),
    ...(nonce ? { nonce } : {}),
    ...(accessToken ? { ath: b64u(createHash("sha256").update(accessToken).digest()) } : {}),
  };
  const signingInput = `${b64u(JSON.stringify(header))}.${b64u(JSON.stringify(payload))}`;
  const sig = await webcrypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key.pair.privateKey, Buffer.from(signingInput));
  return `${signingInput}.${b64u(sig)}`;
}

/** A fetch that carries a DPoP proof and retries once on a fresh nonce. */
function dpopFetcher(key, getToken) {
  let nonce;
  return async (method, url, { body, headers = {}, authorization } = {}) => {
    const bare = authorization === "";
    for (let attempt = 0; ; attempt++) {
      const token = getToken?.();
      const res = await fetch(url, {
        method,
        headers: {
          ...headers,
          DPoP: await proof(key, method, url, { nonce, accessToken: authorization || bare ? undefined : token }),
          ...(bare ? {} : authorization ? { authorization } : token ? { authorization: `DPoP ${token}` } : {}),
        },
        body,
      });
      const fresh = res.headers.get("dpop-nonce");
      if (fresh) nonce = fresh;
      if (attempt === 0 && (res.status === 400 || res.status === 401)) {
        const peek = await res.clone().text();
        if (peek.includes("use_dpop_nonce")) continue;
      }
      return json(res);
    }
  };
}

// ── The run ──────────────────────────────────────────────────────────────────
step(0, "servers");
const pdsInfo = (await json(await fetch(`${PDS}/xrpc/com.atproto.server.describeServer`))).body;
const hostInfo = (await json(await fetch(`${HOST}/xrpc/com.atproto.server.describeServer`))).body;
const hostHealth = (await json(await fetch(`${HOST}/xrpc/_health`))).body;
log("PDS describeServer", pdsInfo);
log("host", { ...hostInfo, ...hostHealth });
const HOST_DID = hostInfo.did;

const chef = await person("chef.test", "devpw-chef-000", "chef@dev.local");
const sous = await person("sous.test", "devpw-sous-000", "sous@dev.local");
log("people", { chef: chef.did, sous: sous.did });

step(1, "start a group and sign in as it (provisionGroup)");
const REDIRECT = "http://127.0.0.1:3000/api/auth/atproto/group-callback";
const GROUP_SCOPE = [
  "atproto",
  `space:${SPACE_TYPE}`,
  `space:${SPACE_TYPE}?manage=create&manage=update&manage=delete`,
  "blob:image/*",
  "include:org.atgrp.authManageBasic",
  "include:org.atgrp.authManageMembers",
  "include:org.atgrp.authManageAdmin",
].join(" ");
const CLIENT_ID = `http://localhost?redirect_uri=${encodeURIComponent(REDIRECT)}&scope=${encodeURIComponent(GROUP_SCOPE)}`;
const key = await dpopKey();
let tokens;
const asGroup = dpopFetcher(key, () => tokens?.access_token);
const label = `h${Date.now().toString(36)}${b64u(randomBytes(3))
  .toLowerCase()
  .replace(/[^a-z0-9]/g, "x")}`;
const handle = `${label}${hostInfo.availableUserDomains[0]}`;
const provisioned = await asGroup("POST", `${HOST}/xrpc/org.atgrp.internal.provisionGroup`, {
  authorization: `Bearer ${await serviceAuth(chef, HOST_DID, "org.atgrp.internal.provisionGroup")}`,
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    handle,
    displayName: "Spike Household",
    joinPolicy: "approval",
    metaPublicRead: false,
    scope: GROUP_SCOPE,
    clientId: CLIENT_ID,
  }),
});
if (!provisioned.ok) {
  log("provisionGroup FAILED", provisioned);
  process.exit(1);
}
tokens = provisioned.body.session;
const GROUP = provisioned.body.did;
log("provisionGroup", { ...provisioned.body, session: { ...tokens, access_token: "<redacted>", refresh_token: "<redacted>" } });

const xrpc = async (method, nsid, { params, input, raw, contentType } = {}) => {
  const qs = params ? `?${new URLSearchParams(params)}` : "";
  return asGroup(method, `${HOST}/xrpc/${nsid}${qs}`, {
    headers: input || raw ? { "content-type": contentType ?? "application/json" } : {},
    body: raw ?? (input ? JSON.stringify(input) : undefined),
  });
};
log("getSession as group", (await xrpc("GET", "com.atproto.server.getSession")).body);

step(2, "name it, read meta + members");
log(
  "put about",
  await xrpc("POST", "com.atproto.space.putRecord", {
    input: {
      space: provisioned.body.meta,
      repo: GROUP,
      collection: "org.atgrp.about",
      rkey: "self",
      record: { $type: "org.atgrp.about", displayName: "Spike Household (renamed)" },
    },
  }).then((r) => ({ status: r.status, body: r.body })),
);
log("meta records", (await xrpc("GET", "com.atproto.space.listRecords", { params: { space: provisioned.body.meta, repo: GROUP } })).body);
const memberRecords = (await xrpc("GET", "com.atproto.space.listRecords", { params: { space: provisioned.body.members, repo: GROUP } })).body;
log("members records", memberRecords);

step(3, "create the household space");
const policies = {
  planned: {
    $type: "org.atgrp.policy",
    publicRead: false,
    grants: [
      { role: "member", read: true, write: false, permissions: [`space:${SPACE_TYPE}?action=create&action=update&action=delete`] },
      { role: "admin", read: true, write: false, permissions: [`space:${SPACE_TYPE}`] },
    ],
  },
};
let created = await xrpc("POST", "com.atproto.space.createSpace", { input: { spaceType: SPACE_TYPE, skey: "self", policy: policies.planned } });
log("createSpace (policy as planned in §5.2)", { status: created.status, body: created.body });
if (!created.ok) {
  for (const [name, perms] of Object.entries({
    "collection=*": [`space:${SPACE_TYPE}?collection=*`, `space:${SPACE_TYPE}?collection=*`],
    "explicit collections": [
      `space:${SPACE_TYPE}?collection=${SAVED}&collection=${COLLECTION}&action=create&action=update&action=delete`,
      `space:${SPACE_TYPE}?collection=${SAVED}&collection=${COLLECTION}`,
    ],
  })) {
    const policy = {
      ...policies.planned,
      grants: [
        { ...policies.planned.grants[0], permissions: [perms[0]] },
        { ...policies.planned.grants[1], permissions: [perms[1]] },
      ],
    };
    created = await xrpc("POST", "com.atproto.space.createSpace", { input: { spaceType: SPACE_TYPE, skey: "self", policy } });
    log(`createSpace retry (${name})`, { status: created.status, body: created.body, policy });
    if (created.ok) break;
  }
}
if (!created.ok) throw new Error("createSpace failed");
const SPACE = created.body.space;
log("getSpace", (await xrpc("GET", "com.atproto.space.getSpace", { params: { space: SPACE } })).body);

step(4, "write and edit a savedRecipe as the group");
const now = () => new Date().toISOString();
const put = (collection, rkey, record, validate) =>
  xrpc("POST", "com.atproto.space.putRecord", { input: { space: SPACE, repo: GROUP, collection, rkey, record, ...(validate === undefined ? {} : { validate }) } });
const tid = () => {
  const s32 = "234567abcdefghijklmnopqrstuvwxyz";
  let n = BigInt(Date.now()) * 1000n * 1024n + BigInt(Math.floor(Math.random() * 1024));
  let out = "";
  for (let i = 0; i < 13; i++) {
    out = s32[Number(n % 32n)] + out;
    n /= 32n;
  }
  return out;
};
const rkey = tid();
const householdOnly = {
  $type: SAVED,
  recipe: { name: "Spike soup", ingredients: ["1 onion", "2 carrots"], instructions: ["Chop", "Simmer"] },
  note: "from chef",
  favorite: false,
  addedBy: chef.did,
  createdAt: now(),
  updatedAt: now(),
};
let firstWrite = await put(SAVED, rkey, householdOnly);
log("putRecord (create, on behalf of chef) under the §5.2 policy", { status: firstWrite.status, body: firstWrite.body });
if (!firstWrite.ok) {
  const variants = {
    "collection=* (no action)": [`space:${SPACE_TYPE}?collection=*`, `space:${SPACE_TYPE}?collection=*`],
    "collection=* with actions for member": [`space:${SPACE_TYPE}?collection=*&action=create&action=update&action=delete`, `space:${SPACE_TYPE}?collection=*`],
    "explicit collections": [
      `space:${SPACE_TYPE}?collection=${SAVED}&collection=${COLLECTION}&action=create&action=update&action=delete`,
      `space:${SPACE_TYPE}?collection=${SAVED}&collection=${COLLECTION}`,
    ],
  };
  for (const [name, [memberPerm, adminPerm]] of Object.entries(variants)) {
    const policy = {
      ...policies.planned,
      grants: [
        { ...policies.planned.grants[0], permissions: [memberPerm] },
        { ...policies.planned.grants[1], permissions: [adminPerm] },
      ],
    };
    const upd = await xrpc("POST", "com.atproto.space.updateSpace", { input: { space: SPACE, policy } });
    firstWrite = await put(SAVED, rkey, householdOnly);
    log(`policy variant: ${name}`, { updateSpace: { status: upd.status, body: upd.body }, putRecord: { status: firstWrite.status, body: firstWrite.body }, policy });
    if (firstWrite.ok) break;
  }
}
log("putRecord validate:true (host does not know our lexicon)", await put(SAVED, tid(), householdOnly, true).then((r) => ({ status: r.status, body: r.body })));
const linkedKey = tid();
log(
  "putRecord with a strongRef to a public at:// uri",
  await put(SAVED, linkedKey, {
    $type: SAVED,
    source: { uri: `at://${chef.did}/exchange.recipe.recipe/3kabcdefghijk`, cid: "bafyreidfayvfuwqa7qlnopdjiqrxzs6blmoeu4rujcjtnci5beludirz2a" },
    addedBy: chef.did,
    createdAt: now(),
    updatedAt: now(),
  }).then((r) => ({ status: r.status, body: r.body })),
);

step(5, "second member joins");
const joinAs = async (who, extra = {}) =>
  json(
    await fetch(`${HOST}/xrpc/org.atgrp.requestJoin`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${await serviceAuth(who, HOST_DID, "org.atgrp.requestJoin")}` },
      body: JSON.stringify({ group: GROUP, ...extra }),
    }),
  );
const membership = (did, roles) =>
  xrpc("POST", "com.atproto.space.putRecord", {
    input: { space: provisioned.body.members, repo: GROUP, collection: "org.atgrp.membership", rkey: did, record: { $type: "org.atgrp.membership", roles, createdAt: now() } },
  });
log("membership written BEFORE sous asked (expect JoinRequestNotFound)", await membership(sous.did, ["member"]).then((r) => ({ status: r.status, body: r.body })));
log("sous requestJoin (policy approval)", await joinAs(sous).then((r) => ({ status: r.status, body: r.body })));
log("membership written as the group (admits sous)", await membership(sous.did, ["member"]).then((r) => ({ status: r.status, body: r.body })));
log(
  "listMembers",
  await json(
    await fetch(`${HOST}/xrpc/org.atgrp.internal.listMembers?group=${encodeURIComponent(GROUP)}`, {
      headers: { authorization: `Bearer ${await serviceAuth(chef, HOST_DID, "org.atgrp.internal.listMembers")}` },
    }),
  ).then((r) => r.body),
);
log(
  "getActorGroups(sous) — the 'which groups am I in' lookup the spec lacks",
  await json(
    await fetch(`${HOST}/xrpc/org.atgrp.internal.getActorGroups?actor=${encodeURIComponent(sous.did)}`, {
      headers: { authorization: `Bearer ${await serviceAuth(sous, HOST_DID, "org.atgrp.internal.getActorGroups")}` },
    }),
  ).then((r) => ({ status: r.status, body: r.body })),
);

step(6, "edit the same record on behalf of the second member; upload an image");
// 1x1 PNG
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const uploaded = await xrpc("POST", "com.atproto.repo.uploadBlob", { raw: png, contentType: "image/png" });
log("uploadBlob as the group", { status: uploaded.status, body: uploaded.body });
const withImage = {
  ...householdOnly,
  recipe: {
    ...householdOnly.recipe,
    ...(uploaded.ok ? { embed: { $type: "exchange.recipe.recipe#imagesEmbed", images: [{ image: uploaded.body.blob, alt: "one pixel" }] } } : {}),
  },
  note: "from chef — and sous added pepper",
  favorite: true,
  updatedAt: now(),
};
log("putRecord (update, on behalf of sous)", await put(SAVED, rkey, withImage).then((r) => ({ status: r.status, body: r.body })));
log(
  "collection record keyed by a ULID-like id",
  await put(COLLECTION, "01kfspike000000000000000000", {
    $type: COLLECTION,
    name: "Weeknights",
    items: [{ savedRecipe: rkey, addedBy: sous.did, addedAt: now() }],
    createdAt: now(),
    updatedAt: now(),
  }).then((r) => ({
    status: r.status,
    body: r.body,
  })),
);

step(7, "read everything back");
log("getRecord", (await xrpc("GET", "com.atproto.space.getRecord", { params: { space: SPACE, repo: GROUP, collection: SAVED, rkey } })).body);
const listed = (await xrpc("GET", "com.atproto.space.listRecords", { params: { space: SPACE, repo: GROUP } })).body;
log("listRecords (all collections)", listed);
log("getLatestCommit", await xrpc("GET", "com.atproto.space.getLatestCommit", { params: { space: SPACE, repo: GROUP } }).then((r) => ({ status: r.status, body: r.body })));
log(
  "listRepoOps",
  await xrpc("GET", "com.atproto.space.listRepoOps", { params: { space: SPACE, repo: GROUP } }).then((r) => ({ status: r.status, body: JSON.stringify(r.body).slice(0, 1200) })),
);
if (uploaded.ok) {
  const cid = uploaded.body.blob.ref.$link;
  const got = await asGroup("GET", `${HOST}/xrpc/com.atproto.space.getBlob?${new URLSearchParams({ space: SPACE, repo: GROUP, cid })}`);
  log("space.getBlob with the group session", {
    status: got.status,
    error: got.ok ? undefined : got.body,
    type: got.headers.get("content-type"),
    disposition: got.headers.get("content-disposition"),
    length: got.headers.get("content-length"),
  });
  const anon = await fetch(`${HOST}/xrpc/com.atproto.sync.getBlob?${new URLSearchParams({ did: GROUP, cid })}`);
  log("sync.getBlob, no auth (a space-only blob must not be public)", { status: anon.status, body: (await anon.text()).slice(0, 200) });
  const viaInternal = await fetch(`${HOST}/xrpc/org.atgrp.internal.getSpaceBlob?${new URLSearchParams({ group: GROUP, space: SPACE, repo: GROUP, cid })}`, {
    headers: { authorization: `Bearer ${await serviceAuth(sous, HOST_DID, "org.atgrp.internal.getSpaceBlob")}` },
  });
  log("internal.getSpaceBlob as sous (service auth)", {
    status: viaInternal.status,
    type: viaInternal.headers.get("content-type"),
    body: viaInternal.ok ? "<bytes>" : (await viaInternal.text()).slice(0, 300),
  });
}

step(8, "token refresh");
const refreshed = await asGroup("POST", `${HOST}/oauth/token`, {
  authorization: "",
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: CLIENT_ID }).toString(),
});
log("refresh", { status: refreshed.status, body: refreshed.ok ? { ...refreshed.body, access_token: "<redacted>", refresh_token: "<redacted>" } : refreshed.body });
if (refreshed.ok) tokens = refreshed.body;

step(9, "member leaves; content stays");
const leave = async (who) =>
  json(
    await fetch(`${HOST}/xrpc/org.atgrp.leaveGroup`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${await serviceAuth(who, HOST_DID, "org.atgrp.leaveGroup")}` },
      body: JSON.stringify({ group: GROUP }),
    }),
  );
log("sous leaveGroup", await leave(sous).then((r) => ({ status: r.status, body: r.body })));
const after = (await xrpc("GET", "com.atproto.space.listRecords", { params: { space: SPACE, repo: GROUP } })).body;
log("records after sous left", { count: after.records?.length, keys: after.records?.map((r) => r.uri ?? r.rkey) });
log("last admin leaveGroup (expect LastConfigurer)", await leave(chef).then((r) => ({ status: r.status, body: r.body })));

step(10, "what happens to the group session when its authoriser stops being admin");
log("sous asks again", await joinAs(sous).then((r) => ({ status: r.status, body: r.body })));
log("sous admitted as admin", await membership(sous.did, ["member", "admin"]).then((r) => ({ status: r.status, body: r.body })));
log("chef demoted to member (by the session chef authorised)", await membership(chef.did, ["member"]).then((r) => ({ status: r.status, body: r.body })));
log(
  "write to the household space after demotion (member may still write)",
  await put(SAVED, rkey, { ...withImage, note: "after demotion", updatedAt: now() }).then((r) => ({ status: r.status, body: r.body })),
);
log("membership write after demotion (member may not)", await membership(sous.did, ["member"]).then((r) => ({ status: r.status, body: r.body })));
log("chef (now a plain member) leaveGroup", await leave(chef).then((r) => ({ status: r.status, body: r.body })));
log(
  "write after the authoriser left (expect the grant to be gone)",
  await put(SAVED, rkey, { ...withImage, note: "after leaving", updatedAt: now() }).then((r) => ({ status: r.status, body: r.body })),
);

step(11, "getGroupAuth: a member's own 15-minute group token, no consent screen");
const memberKey = await dpopKey();
const viaMember = dpopFetcher(memberKey);
const auth = await viaMember("POST", `${HOST}/xrpc/org.atgrp.internal.getGroupAuth`, {
  authorization: `Bearer ${await serviceAuth(sous, HOST_DID, "org.atgrp.internal.getGroupAuth")}`,
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ group: GROUP, space: SPACE }),
});
log("getGroupAuth as sous", { status: auth.status, body: auth.ok ? { ...auth.body, accessJwt: "<redacted>" } : auth.body });

console.log("\n\nSPIKE DONE");
