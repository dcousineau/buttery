# Results — 2026-12-12 household groups, spaces, and drafts

Spec: `docs/plans/2026-12-12-spaces-and-drafts.md` (revision 5). Branch: `feat/household-groups-spaces`.
This file records what was built and where reality differs from the spec. The spec is not edited.

## Status

| Milestone                     | State                     |
| ----------------------------- | ------------------------- |
| M0 — local stack and spike    | **Passed** (gate open)    |
| M1 — lexicons                 | Done                      |
| M2 — schema and draft relabel | Done                      |
| M3 — client and sessions      | Done                      |
| M4 — setup and membership     | Done                      |
| M5 — recipe box               | Done                      |
| M6 — collections              | Done                      |
| Stretch — migration script    | Done on the local stack   |
| M7–M9                         | out of scope for this run |

## Packages moved to an alpha build

**None.** Every step of the round trip works on the released packages already in the repo:
`@atproto/pds` 0.7.0 (through `@atproto/dev-env` 0.8.8), `@atproto/oauth-client-node` 0.5.25,
`@atproto/lex` 0.8.3. The spec preferred the released set if it worked, so the alpha builds
(`0.0.0-spaces-alpha-20261124235736`) were **not installed and not run**. Milestone 9 has nothing
to revisit here. `@atproto/lex-space` is not installed either: Buttery reads and writes the
group's own repo with the group session and plain XRPC calls, which needs no space reader.

---

## M0 — Local stack and spike

### What was built

- `docker-compose.yml`: service `group-host`, image `ghcr.io/bluesky-social/group-host:0.16.0`,
  port 2600, data in `.dev-data/group-host` (bind mount).
- `scripts/dev/group-host-entry.mjs`: container entry point. Forwards the container's
  `localhost:2582` / `:2583` to the machine running docker, then starts the host. The host follows
  DID documents, and those name the PDS as `http://localhost:2583`; inside a container that would
  be the container itself. This avoids host networking, so it works on Linux and Docker Desktop.
- `process-compose.yaml`: process `group-host` (after `atproto-dev-env`; `web` waits for it).
- `services/atproto-dev-env`: seeds a second account, `sous.test` / `devpw-sous-000`.
- `services/web/.env.example`: `GROUP_HOST_URL=http://localhost:2600`. Existing `.env` files are
  never rewritten by the bootstrap script, so the app must default to this address in local dev.
- Two spike scripts, kept as evidence (local stack only):
  - `scripts/dev/spike-group-host.mjs` — raw XRPC + hand-made DPoP. Covers the whole round trip.
  - `services/web/scripts/spike-group-oauth.mjs` — the same through `@atproto/oauth-client-node`,
    the way the app will do it, with OAuth-scoped personal sessions.

Host settings used locally: `PUBLIC_URL=http://localhost:2600` (test-network mode),
`PLC_URL=http://localhost:2582`, `DID_WEB_SCHEME=http`, `HANDLE_RESOLVERS=http://localhost:2583`,
`HANDLE_DOMAIN=.household.test`, `INVITE_REQUIRED=false`, `RATE_LIMITS=off`,
`DNS_SERVERS=127.0.0.1:1`, `PROVISIONING_CLIENTS=*`. Host DID: `did:web:localhost%3A2600`.

### Commands run

```sh
pnpm atproto:dev-env                      # released PDS 0.7.0 + PLC
docker compose up -d group-host
node scripts/dev/spike-group-host.mjs     # → "SPIKE DONE"
node services/web/scripts/spike-group-oauth.mjs   # → "SPIKE 2 DONE"
process-compose up --detached             # whole stack; group-host Ready, web Ready
```

### Round trip proven (all against released PDS 0.7.0)

| Step                                                                       | Result                           |
| -------------------------------------------------------------------------- | -------------------------------- |
| Start a group (`org.atgrp.internal.createGroup`, service auth)             | 200                              |
| Sign in as the group, no browser step (see deviation 2)                    | 200                              |
| Name it (`org.atgrp.about`, `self`, in `meta`)                             | 200, `validationStatus: valid`   |
| Create the household space (`com.atproto.space.createSpace`, `skey: self`) | 200                              |
| Second member asks to join, group writes their membership                  | 200                              |
| Write a `savedRecipe` as the group, then edit it                           | 200, `validationStatus: unknown` |
| `savedRecipe` holding a `strongRef` to a public `at://` URI                | 200                              |
| Collection record keyed by a ULID                                          | 200                              |
| Upload an image blob, reference it from the record, read it back           | 200, `image/png`                 |
| Read back (`getRecord`, `listRecords`, `getLatestCommit`, `listRepoOps`)   | 200                              |
| Refresh the group session (`restore(did, true)`)                           | 200                              |
| Member leaves (`org.atgrp.leaveGroup`); records still there                | 200, 4 records before and after  |
| Last admin tries to leave                                                  | 400 `LastConfigurer`             |
| Public `exchange.recipe.recipe` publish with the widened personal scope    | 200                              |

### Deviations from the spec, and why

1. **Method names.** The spec says `org.atgrp.createGroup` and `provisionGroup`. In host 0.16.0
   they are `org.atgrp.internal.createGroup` and `org.atgrp.internal.provisionGroup`: the host's
   own methods, "not part of the Atmosphere Groups spec, and may change". `requestJoin` and
   `leaveGroup` are spec methods (`org.atgrp.requestJoin`, `org.atgrp.leaveGroup`). Pinning the
   host version (D2) is what makes relying on `internal.*` acceptable.

2. **Group sign-in without the host's console.** The spec has the admin "sent through OAuth
   against the new group's DID". On the host that means its console (a second web app in the same
   image) shows the approval page, and the console signs people in as an OAuth client of their PDS
   — which a PDS only allows over https at a hostname. Instead Buttery does ordinary atproto OAuth
   against the group DID and then approves its own request **as the admin**:
   `oauth.authorize(groupDid)` → take `request_uri` from the returned URL →
   `org.atgrp.internal.approveAuthorization { requestUri, group }` with service auth from the
   admin's PDS → the host returns the redirect URL with `code`/`state`/`iss` →
   `oauth.callback(params)`. The host records the grant as that admin's, exactly as if they had
   pressed the button. The admin's consent is given twice: at their own PDS, whose consent page
   covers the `rpc:` scopes, and in Buttery's create-household disclosure. The console is **not
   run** locally. Whether production should show the host's own approval page instead is a
   decision for milestone 9.

3. **`provisionGroup` is not used.** It works (spike 1), but `createGroup` + the flow in (2) is
   one path for setup, re-authorisation and the migration script, and it goes through
   `NodeOAuthClient`, so sessions are stored and refreshed like personal ones with no hand-made
   DPoP. `PROVISIONING_CLIENTS=*` stays in the dev compose file; harmless.

4. **Join policy is `approval`, not `invite`.** Writing a membership record for someone who has
   not asked fails `JoinRequestNotFound` ("a membership admits one who has"). Under `invite` a
   person cannot ask without an invite record in their inbox space, which needs a `space:` scope
   at their PDS and a resolvable inbox lexicon. So redeeming a Buttery invite link is two calls:
   the joiner's personal session calls `org.atgrp.requestJoin` (→ `pending`), then Buttery writes
   their `org.atgrp.membership` as the group (→ admitted). Buttery's invite token stays the gate;
   a stray join request from someone without a token just sits pending and is never admitted.

5. **Policy permission strings.** The strings in §5.2 are accepted by `createSpace` but grant
   nothing: every write fails `403 Forbidden — the member who signed this app in may no longer
   write recipes.buttery.savedRecipe as the group`. A space permission must name collections.
   Working policy:

   ```json
   {
     "$type": "org.atgrp.policy",
     "publicRead": false,
     "grants": [
       { "role": "member", "read": true, "write": false, "permissions": ["space:recipes.buttery.household?collection=*"] },
       { "role": "admin", "read": true, "write": false, "permissions": ["space:recipes.buttery.household?collection=*"] }
     ]
   }
   ```

6. **No lexicons published to the dev PDS, no lexicon authority set.** The spec asked for this so
   the PDS would grant `space:` scopes. No personal session asks for a `space:` scope: people only
   call host methods (`rpc:` scopes), and every space read and write goes through the group
   session at the host. The host does not resolve `recipes.buttery.household` either. Milestone 9
   still has to publish the lexicons for other apps.

7. **No membership confirmation record.** `org.atgrp.confirmation` is written by the member, in
   their own repo in the group's members space, at their own PDS. That needs the `space:` scope
   from (6). The host admits and lists members without it; apps that show only confirmed members
   would not show Buttery's. Not built.

8. **`include:org.atgrp.authParticipate` is not requested** for personal sessions. It only
   resolves where the PDS can read the lexicon. Direct `rpc:<method>?aud=*` scopes are used.

### Answers to section 9

1. **Which package set works?** The released one, entirely (see above). Alpha builds were not
   run. Nothing Buttery already does was touched: public publish was re-checked with the widened
   scope (200).

2. **Can a loopback OAuth client on plain http sign in as a group on a local host?** Yes. The
   loopback client id (`http://localhost?redirect_uri=…&scope=…`) is accepted by the host's
   `/oauth/par` and `/oauth/token` on http. The host's console could not be used on http, and is
   not needed (deviation 2).

3. **The group session.**
   - _Tied to the admin who authorised it?_ Yes. The token response carries `member`, the
     approver's DID. The host re-checks that member's roles on every write.
   - _How long does it live?_ Access token 1 hour. The grant lapses after 14 days without a
     refresh for a public client, 90 for a confidential one; each refresh restarts it. A refresh
     token works once.
   - _Authoriser demoted to `member`:_ the session keeps working for what a member may do. Writes
     to the household space still succeed (200). Membership writes fail
     `403 Forbidden — … may no longer write org.atgrp.membership as the group`.
   - _Authoriser leaves or is removed:_ the grant is deleted. The next call fails
     `401 invalid_token — an unknown or lapsed token`.
   - So `needs_reauth` is: a 401 on any group call, or a 403 `Forbidden` on a membership or
     `about` write. Any current admin re-authorises with the flow in deviation 2.
   - _Is `provisionGroup` worth using?_ No (deviation 3).
   - Also available: `org.atgrp.internal.getGroupAuth` gives any member a 15-minute, never
     refreshed group token by service auth plus a DPoP proof. This is D6's named alternative. Not
     used.

4. **Permission strings.** See deviation 5. `member` needs nothing else to write as the group.
   The group session's scope must also hold `manage=create` to create the space. Requested group
   scope:

   ```
   atproto
   space:recipes.buttery.household
   space:recipes.buttery.household?manage=create&manage=update&manage=delete
   blob:image/*
   include:org.atgrp.authManageAdmin
   ```

   The host narrows it to what the approver's roles hold and expands the set. `authManageAdmin`
   contains `authManageBasic` (the about record) and `authManageMembers` (memberships), plus the
   config record (join policy). A plain member approving would get less.

   Personal scope, added to today's: `rpc:<method>?aud=*` for each host method a person calls —
   `org.atgrp.internal.createGroup`, `org.atgrp.internal.approveAuthorization`,
   `org.atgrp.requestJoin`, `org.atgrp.leaveGroup` (and `org.atgrp.internal.getGroup` if read).
   The PDS mints service auth for these from an OAuth session
   (`com.atproto.server.getServiceAuth?aud=<host did>&lxm=<method>`); proxying with
   `atproto-proxy: <host did>#atgrp` works too.

5. **Does the host validate our records? Does it accept a strongRef to a public URI?** It does not
   validate them: `validationStatus: "unknown"`, and `validate: true` is refused (`no lexicon is
   known for recipes.buttery.savedRecipe`). So Buttery's own validator (M1) is the only check. It
   validates `org.atgrp.*` records itself, always. A `com.atproto.repo.strongRef` to a public
   `at://` URI inside a space record is accepted.

6. **Blobs.** There is no space-specific upload. `com.atproto.repo.uploadBlob` with the group
   session (scope `blob:image/*`), then reference the blob from a space record. A blob no record
   takes within a day is swept. A blob only a space holds is **not** public:
   `com.atproto.sync.getBlob` answers `BlobNotFound`. It is read with
   `com.atproto.space.getBlob?space=&repo=&cid=` and the group session (200, sent as a download).
   So members' browsers get household-only images **through Buttery**: a server route that runs
   `assertMember`, then streams the blob with the group session. (`org.atgrp.internal.getSpaceBlob`
   also serves it to a member by service auth; not needed.) Upload limit on the host: 50 MiB; the
   dev PDS allows 5 MiB.

7. **Listing and change detection (M8).** `com.atproto.space.listRecords` (group session; pages
   of 50, up to 1000, optional `collection`). For changes: `com.atproto.space.getLatestCommit`
   returns the repo `rev` — compare it with the last one seen — and `com.atproto.space.listRepoOps`
   returns the ops in order with each record's value. The host's notify hook
   (`authorizeSpaceSync` with `notify` → `notifySpaceUpdate`) reports writer-set changes, lapses
   and deletion, not each record write, and needs an endpoint the host can reach. Polling `rev`
   is the answer for M8. Membership and name changes: `listRecords` on the `members` and `meta`
   spaces the same way.

8. **What the consent screens say.** The group consent screen is never shown (deviation 2). The
   PDS's page for the personal scope reads: "An application on your device wants to access your
   account — **Repository**: Publish changes — **Authenticate**: Perform actions on your behalf".
   The `rpc:` scopes are not itemised on it.

9. **Host operations for M9** (from the host's `docs/deploying.md`):
   - State is one directory: `host.sqlite` (repos, spaces, members), blobs, `host-secrets.json`
     (the keys that sign every group's identity — cannot be replaced once lost; keep its backup
     apart from the rest), `logs.sqlite`, `stats.sqlite`.
   - Backup: `sqlite3 host.sqlite "VACUUM INTO '…'"` plus the blobs, on a schedule. "Scheduled
     backups aren't in the repository yet."
   - Upgrade: pull the new image, stop the old host, start the new one. Never run two hosts over
     one data directory.
   - It needs a domain with a wildcard name (each group's handle is an address under it) behind a
     proxy that terminates TLS.

### Other things later milestones need to know

- **Space reference format:** `at:space/<group did>/<space type>/<skey>`. `createGroup` returns
  the `meta` and `members` refs; the household space is
  `at:space/<group did>/recipes.buttery.household/self`.
- **Record URIs** in a space: `<space ref>/<repo did>/<collection>/<rkey>`.
- **`putRecord` in a space** takes `{ space, repo, collection, rkey, record }` and creates or
  replaces. `repo` is the group DID. There is no `swapRecord` on space writes.
- **Group handle** must be exactly one label under `HANDLE_DOMAIN`. A lowercased ULID is a valid
  label. The address domain comes from the host's `describeServer.availableUserDomains[0]`.
- **Host DID** comes from the host's `describeServer.did`; never hardcode it.
- **`org.atgrp.internal.getActorGroups`** lists the groups a person is in on this host. The spec
  says the protocol has no such lookup; the host has one. Buttery keeps its own index anyway.
- **The dev data directories must be deleted together.** `.dev-data/group-host` holds groups whose
  DIDs live in the PLC snapshot under `.dev-data/atproto`.
- **Roles on a membership record must include `member`** (`MemberRole` otherwise). An admin is
  `["admin", "member"]`.
- **Removing a member** is deleting their membership record as the group.
- **Errors worth mapping:** `LastConfigurer` (last admin leaving or being demoted),
  `JoinRequestNotFound`, `HandleTaken`, `NotAMember`, 401 `invalid_token`, 403 `Forbidden`,
  403 `ScopeMissing`.

---

## M1 — Lexicons

### What was built

- `packages/lexicons/lexicons/recipes.buttery.{household,savedRecipe,collection}.json`, as in
  spec 5.2–5.4. The released `@atproto/lex` 0.8.3 builds a `"type": "space"` lexicon as is.
- `packages/lexicons/lexicons/org/atgrp/{about,config,membership,policy,role}.json`, byte-identical
  to group-host 0.16.0 (commit `df9a0ee`). No patches.
- `packages/lexicons/src/household.ts`: `HOUSEHOLD_SPACE_NSID`, `SAVED_RECIPE_NSID`,
  `HOUSEHOLD_COLLECTION_NSID`, `householdSpaceRef(groupDid)`.
- `packages/lexicons/src/validate.ts`: `validateSavedRecipe` (lexicon check, then the two rules of
  spec 5.3) and `validateHouseholdCollection` (lexicon check). The host validates neither record,
  so these are the only check before a write.
- Tests: validators, constants, and the drift test (`saved-recipe-drift.test.ts`).

### Deviations

- `org.atgrp.defs`, `invite` and `confirmation` are not vendored: nothing Buttery writes uses them.
- `org.atgrp.policy` is an object (the `createSpace` policy value), not a record.
- `validateHouseholdCollection` is extra to the spec.

### Tests

`pnpm --filter @buttery/lexicons build | typecheck | test` — pass, 52 tests in 3 files.
CI (`.github/workflows/pr.yml`) runs only web's tests; the new package tests run under root
`pnpm test`. CI was left alone.

### Notes for later

- Records read back as JSON need `jsonToLex(...)` before validating, or image blobs are refused.
- Unknown property names are not refused at runtime; type records as the generated types.
- "Must have name, ingredients, instructions" means present; an empty list passes.
- A household collection may be longer than a public `exchange.recipe.collection` allows.

---

## M2 — Schema and draft relabel

### What was built

- Migration `1798171760035_recipe_visibility_draft_public`: `private` → `draft`, and a check
  constraint `draft | public`. `down` drops the check only; it cannot know which rows were private.
- Migration `1798171760564_household_space_index` (additive): `household_group`; `rkey`,
  `record_cid`, `publish_state`, `overrides` on `household_recipe`; `space_cid`, `publish_state`
  on `recipe_collection`; `household_space_pending_delete`.
- `lib/recipes/visibility.ts`: `displayedRecipeState(...)`, the one place displayed state is
  computed.
- DTOs: `unpublished` is gone; `visibility`, `edited`, `pending` replace it. The offline cache
  schema version went 1 → 2 (one cold refetch per user).
- `components/ui/visibility-badge.tsx`: `VisibilityBadge`, `VisibilityGlyph`. Replaces the three
  hand-rolled pills. Ledger glyph, smart scopes (`drafts | household | public`), copy.
- `docs/BRAND.md` and the design-system skill updated.

### Deviations

- **The relabel rewrites one column of existing rows.** The spec calls for it ("additive plus one
  relabel"). Nothing else in any row changes; the preservation test asserts that.
- **`household_space_pending_delete` is not in the spec.** Deleting an index row would lose the
  fact that a delete is owed to the space. It follows from D5 (outbox) and section 4 (real delete).
- `household_member.role` keeps the values `owner | member`. `owner` is the mirror of the group's
  `admin`; `member` of `member`. The column is free text and no row was renamed.
- `saveRecipe` no longer takes a `visibility` input; both old values meant draft.
- The detail pane and create form were only relabelled here; their new behaviour is M5.
- `/design-sync` was **not run**: it pushes to a service outside this session.

### Tests

- `db/household-space-migrations.db.test.ts`: in a transaction that always rolls back, runs both
  `down`s, seeds old-shape rows (a `private` recipe included), hashes 13 tables, runs both `up`s,
  hashes again. Counts and hashes match on every old column except `recipe.visibility`. It does not
  cover lock time on a large table. **A later migration that depends on these columns will make
  these `down`s fail and the test must then change.**
- `pnpm typecheck`, `pnpm lint`, `pnpm format:check` — pass. `pnpm test` — pass (web: 1033 tests,
  59 files). `pnpm --filter @buttery/web test:db` — 356 passed, 14 files.
- Browser: ledger, detail pane, scope tree, planner popover and create form show the right state
  for seeded draft, household, pending and public-edited rows. Not opened: preview dialog,
  import-done screen, collection dialogs, mobile, dark mode.

---

## M3 — Client and sessions

### What was built

- `lib/atproto/scopes.ts`: the personal scope now carries `rpc:` scopes for the group host calls;
  the group scope is separate. Client metadata declares the union.
- `lib/atproto/group-host.ts` (server only): `callHostAsPerson`, `assertPersonMayCall`,
  `authorizeGroupSession` (the console-less sign-in from M0), `revokeGroupSession`, `callAsGroup`,
  `fetchAsGroup` (raw, for blobs), `describeGroupHost`.
- `lib/atproto/group-host-errors.ts`: `GroupHostError {status, error}` and its subclasses
  `GroupSessionLostError`, `GroupForbiddenError`, `LastAdminError`.
- `lib/atproto/group-host-url.ts`: `GROUP_HOST_URL`, defaulting to `http://localhost:2600` only
  when the app itself runs on loopback.
- `lib/atproto/return-to.ts`: after a personal re-auth the person lands back on the page or form
  they left.
- A grant that predates the new scopes: the PDS answers `getServiceAuth` with 403
  `ScopeMissingError`; that maps to `AtprotoScopeError` → `reauth_required` → the existing re-auth
  dialog.

### Deviations

- Signing in to Buttery with a household group's own handle is refused. It would overwrite the
  stored group session. Not in the spec.
- Re-auth keeps the browser session, so the active household survives it.
- The lock around refreshing a group session is per process. Several web replicas could race.
  Local dev runs one; this is an M9 matter.

## M4 — Household setup and membership

### What was built

- `server/household/group.ts`: `loadHouseholdGroup`, `withHouseholdGroup`, `callAsHousehold`
  (marks `needs_reauth` on a lost or forbidden session), `requireActive`, `resolveRefusals`.
- `lifecycle.ts`, `membership.ts`, `join.ts`, `account.ts`, `group-mapping.ts`: create, rename,
  delete; join by invite; leave, remove, promote, demote; reconnect.
- Every change runs in the same order: check in Postgres, call the host, then one Postgres
  transaction that checks again. No transaction stays open across a host call. Host calls can be
  repeated, so a retry heals a half-finished change.
- Create: `createGroup` → group sign-in → `createSpace` → one transaction. Any failure revokes the
  session and deletes the group; if that cleanup fails the group DID is logged.
- An invite use is spent only in the last transaction, so it survives a re-auth.
- If another owner removes or demotes the authorising owner, the acting owner takes over the
  authorisation first. If the authorising owner leaves or demotes themselves, the household
  becomes `needs_reauth` and any owner can reconnect it.
- UI: a disclosure on create and join saying what a household account is (it never says
  "encrypted"), and a "Household account" section in settings with state, handle and Reconnect.
- `scripts/e2e-households.mjs`: a browser run against the real stack.

### Deviations

- **Household names are at most 64 characters** (was 100): the group's `displayName` allows 64
  graphemes. Longer old names still show; a rename must shorten them.
- The UI says "Needs reconnecting" / "Reconnect", not "re-authorise".
- While a household is `needs_reauth`, joining, renaming and role changes wait. Leaving works.
- Deleting a household revokes Buttery's group session but leaves the group on the host.
- A household with no `household_group` row (made before this change) stays Postgres-only.
- A production host with `INVITE_REQUIRED` on would refuse new founders (M9).

### Tests

- `pnpm typecheck`, `pnpm format:check` — pass. `pnpm lint` — exit 0, 3 warnings in untouched
  files. `pnpm test` — pass (web: 1095). `pnpm --filter @buttery/web test:db` — 385 passed, 15
  files.
- `node services/web/scripts/e2e-households.mjs` — 39 of 39: create, join with an old grant
  (refused, reconnect, returns to the invite), promote, demote, rename, takeover, authoriser
  leaves → needs reconnecting → reconnect, last owner cannot leave, delete. Each step is checked
  in Postgres and on the host.
- With the host mocked only: create failing part-way, host down, the last-use invite race, an
  owner removing a member, an owner demoting themselves, group-less households.
- Not exercised: accepting a bound invite from the onboarding card; phone width; screen reader.
- `.dev-logs/web.log` during the e2e shows `Unknown authorization session` twice (the script
  plants old grants) and `aborted`/`ECONNRESET` twice (believed to be requests cut by page
  navigation; not traced).

### Notes for later

- **After pulling, each local account must sign in again once**: the dev client id contains the
  scope string.
- `importMemberRecipes` still inserts box rows as `draft` inside the create and join transactions.

---

## M5 — Recipe box in the household space

### What was built

- **Write path** (`server/household/box-sync.ts`, `space.ts`, `saved-recipe.ts`): the Postgres
  change and `markBoxStale` commit in one transaction; `pushRecipes` then writes the
  `recipes.buttery.savedRecipe` record as the group and marks the row `synced`. No transaction is
  open during a host call. A request waits at most 8 s for the host, then answers `pending`.
- Every box action returns `household: "none" | "synced" | "pending" | "needs_reauth"`.
- **Catch-up** (`flushHousehold`): writes stale rows, then owed deletes. One run per household per
  process, up to 200 of each, 4 at once, a 30 s rest after a host failure. It starts when the box
  is opened, after any push, on create, join and backfill, after an import chunk, and after
  reconnecting.
- **Unsave**: the delete is recorded in `household_space_pending_delete` in the same transaction
  as the row delete, then sent to the host.
- **Household-only recipes**: the create form's main button is "Save to {householdName}", with
  "Save & publish publicly" beside it. They can be edited at `/household/recipes/<id>/edit`
  (no recipe editing existed before). The photo is uploaded to the group repo and referenced from
  the record; Buttery's UI still serves it from its own bucket.
- **Publishing** a household recipe writes `exchange.recipe.recipe` to the member's own PDS; the
  savedRecipe keeps its key, gains `source` and drops `recipe`. The note never reaches the public
  record.
- **Pipeline autoimport**: its insert sets `publish_state='stale'` and mints the rkey when the
  household has a group. The pipeline holds no group session, so the web app writes the record the
  next time the box is used.
- Migration `1798173861461_household_recipe_space_outbox` (additive): `space_revision`,
  `space_image` on `household_recipe`.
- `packages/pipeline-contract/src/tid.ts`: `mintTid`, shared by web and pipeline.

### Deviations

- **A revision counter, not a row lock held across the write.** A write whose `space_revision`
  has moved on is made again. Holding a lock across a host call would hold a transaction open.
- **Photos over 1 MB are left out of the record.** The lexicon caps the blob at 1,000,000 bytes;
  Buttery accepts 2 MB. The recipe is still written and the UI still shows the photo.
- Edits to an imported recipe keep the original attribution, whatever the form sends.
- `/design-sync` not run (pushes outside this session). `BRAND.md` and the skill are updated.

### Bugs found that predate this change (fixed)

- Publishing stored an empty `recipe_image.blob_cid`, so the photo was missing after publish.
- Autoimport kept adding a former member's new recipes to a household they had left, and to
  deleted households.

### Known gaps

- `source.cid` is the version Buttery's index held at write time; a later change by the author
  does not rewrite the savedRecipe.
- A crash between a late write and its re-check can leave an older version in the space until the
  next change.
- A record the lexicon or host refuses stays `stale` (shown as pending) and is retried only after
  another change or a restart.
- After a large import, leftover rows may wait until the box is next opened.
- With publishing disabled, saving a leftover draft in a household with a group can report
  `synced` although nothing was owed.

### Tests

- `pnpm typecheck`, `pnpm lint` (warnings only, in untouched files), `pnpm format:check` — pass.
- `pnpm test` — pass: web 1134, pipeline 169, food 156, recipe-extract 75 (7 skipped), lexicons
  52, recipe-schemas 49. The grocery calibration tests ran on an empty corpus and asserted nothing.
- `pnpm --filter @buttery/web test:db` — 407 passed. `pnpm --filter @buttery/pipeline test:db` —
  43 passed.
- `node services/web/scripts/e2e-recipe-box.mjs` — all 40 checks pass: save a public recipe, make a
  household recipe with a photo, edit, note, favourite, second member reads and changes them,
  autoimport via the sweep, publish, save an old draft, a change while the account needs
  reconnecting, unsave. Each step is checked in Postgres and by reading the record from the host.
- `node services/web/scripts/e2e-households.mjs` — still all pass.
- Not tested: "Save & publish publicly" and the import screens in a browser; offline; screen
  readers; phone width; two web processes writing one recipe; publishing a recipe with overrides
  (no UI makes overrides yet).

---

## M6 — Collections

### What was built

- Each collection in a household with a group is one `recipes.buttery.collection` record in the
  household space, keyed by `recipe_collection.id`. Items refer to savedRecipe records by
  `household_recipe.rkey`. Create, rename, describe, file, unfile and reorder rewrite the record.
  The order of the collection list itself is in no record.
- Each edit is one transaction that locks the box rows, then the collection row (each in id
  order), and marks it `stale`; after commit the record is written and marked `synced`. A failed
  write stays `stale` and catch-up heals it.
- `box-sync.ts` is now one write engine for both record kinds (`collection-sync.ts` supplies the
  collection side). `household-collection.ts` is the pure record builder.
- A recipe with no record key is saved to the household before a collection record refers to it.
- Taking a recipe out of the box takes it off every collection, rewrites those records, then
  deletes its savedRecipe.
- Deleting a collection records an owed delete in the same transaction.
- UI: the tree and edit dialog show draft, household only or public, plus "Not yet saved to
  household". The hardcoded draft line is gone.
- Migration `1798175542703_recipe_collection_space_outbox` (additive): `space_revision`.

### Deviations

- The row lock is not held across the host call; a revision counter orders writes, as in M5.
- **Any member can now delete an unpublished collection** (plan section 4). A published one still
  needs an owner. Before, every delete was owner-only.
- Public publishing of a collection is kept as it was: owner-only, a separate public record.
- The edit dialog sends only the fields the person changed, so saving a description cannot undo
  another member's rename.
- `CACHE_SCHEMA_VERSION` 2 → 3: saved offline caches are dropped once.
- Removed: `pushDelete`, `collectionsHoldingRecipe`, `notifyStale`.

### Tests

- `pnpm typecheck`, `pnpm format:check` — pass. `pnpm lint` — exit 0, 3 warnings in untouched
  files. `pnpm test` — pass (web 1155). `pnpm --filter @buttery/web test:db` — 424 passed.
  `pnpm --filter @buttery/pipeline test:db` — 43 passed.
- `node services/web/scripts/e2e-collections.mjs` — 53 of 53: make, add, rename, remove, reorder,
  **both members editing at the same moment** (both edits land, one record on the host), an old
  collection, publish, a change while the account needs reconnecting, unbox, delete, a member
  leaving (their content stays). The other two e2e scripts still pass (39 and 40).
- Not tested: two web processes writing one record; a collection over the lexicon's 2000 items;
  the collections drawer and edit sheet at phone width; screen readers.
- Catch-up starts when someone opens the recipe box, so an owed write waits until then.

---

## Stretch — migration script for households made before this change

**How far it got: working on the local stack, with one part of 6.5 narrower than the plan.**

### What was built

- `pnpm --filter @buttery/web migrate:households` (`scripts/migrate-households.ts`, logic in
  `server/household/migrate.ts`). Flags: `--dry-run`, `--household <id>`, `--allow-remote`.
- For each live household, oldest first: start a group through the first owner whose stored
  session can make the calls; record it in one transaction that also marks every draft `stale`;
  join the members; write the records with the M5/M6 write engine until nothing is owed.
- Resumable: the group's handle comes from the household id, so a run that died before recording
  the group finds it again by handle. A second run does nothing for finished households. A
  Postgres lock stops two runs at once.
- No schema migration. No existing row's content changes (the e2e hashes old columns).
- Exit 1 if any household failed or the run could not start. Skips and waiting members exit 0 and
  have their own summary lines.

### Deviations

- **A member with no usable stored session is not put in the group.** The plan says to write a
  membership record for every member; the host only admits someone whose own session asked to
  join (M0 deviation 4). The household still migrates; that person stays a member in Buttery only,
  is reported as WAITING, and a later run joins them after they sign in again.
- **"Finished the next time an owner signs in" is not automatic.** Someone must run the script
  again. Doing it in the app would change app behaviour, which the stretch may not do.
- A household where no owner has a usable session is skipped and stays Postgres-only.
- A household in `needs_reauth` is skipped with a message to press Reconnect.
- It also finishes households that already have a group and still hold unwritten rows; those
  cannot be told apart from half-done migrations.
- Names over 64 graphemes are shortened for the group only.
- Added, not asked for: it refuses a non-local database, group host or app URL without
  `--allow-remote`.
- Records go one at a time, not in batches.

### Changes to M0–6 code (no app behaviour change)

- `household/group.ts` gained `startGroup`, `createHouseholdSpace`, `recordHouseholdGroup`, moved
  out of `lifecycle.ts`, which now calls them. `box-sync.ts` exports `catchUp`.
  `lib/atproto/group-host.ts` gained `findGroupByHandle`.

### Tests

- `server/household/migrate.db.test.ts` (13, host mocked): dry run writes nothing, full run,
  re-run is a no-op, resume after a failure, owner without a session, a second owner, a refused
  record, a long name, `needs_reauth`, concurrent runs, a deleted household, unchanged row hashes.
- `node services/web/scripts/e2e-migrate-households.mjs` — 25 of 25 on the real local host: seeds
  an old household, dry run, real run with one member's session set aside (WAITING), second run
  (joins), third run (nothing to do); records read back from the host; both accounts open the
  household in a browser.
- Not tested: a real rate limit or mid-content failure on the real host; more than 200 records or
  1000 members; a session with the scopes that has lapsed; edits in the app during a migration;
  `--allow-remote`.
- The app and the script are separate processes; both refreshing one person's session at the same
  moment could lose it (the per-process lock noted under M3). Run it at a quiet time.

---

## Final verification (run by the orchestrating session after the stretch)

| Command                                                | Result                                                                                                  |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `pnpm typecheck`                                       | exit 0                                                                                                  |
| `pnpm lint`                                            | exit 0; 3 warnings, in `PlanDaysAgenda.tsx`, `CookPhase.tsx`, `useWindowedRows.ts` (untouched)          |
| `pnpm test`                                            | exit 0: web 1168, pipeline 169, food 156, recipe-extract 75 (7 skipped), lexicons 52, recipe-schemas 49 |
| `pnpm --filter @buttery/web test:db`                   | 437 passed, 18 files                                                                                    |
| `node services/web/scripts/e2e-households.mjs`         | 39 of 39                                                                                                |
| `node services/web/scripts/e2e-recipe-box.mjs`         | 40 of 40                                                                                                |
| `node services/web/scripts/e2e-collections.mjs`        | 53 of 53                                                                                                |
| `node services/web/scripts/e2e-migrate-households.mjs` | 25 of 25                                                                                                |

The four e2e scripts drive a browser at `http://127.0.0.1:3000` against the running stack.

### Section 11 acceptance

| Item                                                                                             | State                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Results doc exists, covers every milestone, answers section 9                                    | Verified                                                                                                                                                                             |
| `process-compose up --detached` brings up the group host                                         | Verified in M0; not repeated from a cold start after M6                                                                                                                              |
| Test, typecheck, lint, test:db pass; no flag or env var                                          | Verified                                                                                                                                                                             |
| Pre-existing rows present, unchanged, draft or public                                            | Verified by the migration preservation test (hashes) on seeded rows; not on a copy of real data                                                                                      |
| Create makes group and space; second account joins by link; both write                           | Verified in a browser                                                                                                                                                                |
| A household from before the change still opens, content shows as draft                           | Partly: db tests for a group-less household, and a browser check of old rows inside a household with a group. A group-less household was not opened in a browser before migrating it |
| savedRecipe with `source` / with `recipe` and no `source`; both read back                        | Verified                                                                                                                                                                             |
| A note or favourite by one member is visible to another, stored on the savedRecipe               | Verified                                                                                                                                                                             |
| Publishing: no note in the public record, `source` set on the same record, collections unchanged | Verified (recipe-box and collections e2e)                                                                                                                                            |
| Two members editing one collection both see both edits; one record                               | Verified, within one web process                                                                                                                                                     |
| A member leaving removes no content                                                              | Verified                                                                                                                                                                             |
| States distinguishable without colour; no copy claims encryption                                 | Icon plus text label seen in tree, dialog, ledger; the only "encrypt" in UI copy says "private but not encrypted" (grep). No full copy audit, no screen reader                       |

### Open decisions for the owner

1. The `private` → `draft` relabel rewrites one column of existing rows. The plan asks for it; the
   brief says migrations never rewrite rows.
2. Buttery approves its own group sign-in with no consent screen (`approveAuthorization`).
3. The work leans on host-specific `org.atgrp.internal.*` methods.
4. Any member can delete an unpublished collection (plan section 4); it was owner-only.
5. Household names are capped at 64 characters.
6. Photos over 1 MB are left out of the household record.
7. Should a waiting member be joined by the app when they next sign in, not by a re-run?
8. `/design-sync` is owed for the `BRAND.md` and skill edits.
