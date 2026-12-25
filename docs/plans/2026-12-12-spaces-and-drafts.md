# 2026-12-12 — Household groups, spaces, and drafts

Status: **revision 5 (2026-12-24) — approved to build on branch `feat/household-groups-spaces`, local dev only.** Nothing here ships to production or publishes a lexicon until the user says so (milestone 9).

Revision 5 changes: no feature flag — the branch is a one-way change, and every new household is a group from creation. Moving _existing_ households and their content is a stretch milestone (a best-effort migration script), not part of the playable target.

Revision 4 changes:

- Atmosphere Groups plus atproto spaces is **the** path. There is no fallback design; if milestone 0 fails, stop and report.
- One record per boxed recipe (`recipes.buttery.savedRecipe`) replaces three ideas from revision 3. It optionally **links** to a public recipe, carries **overrides** merged on top of it, carries the household's **note** and favourite, and holds the whole recipe when there is no public record.
- The household space becomes the **source of truth** for the recipe box and collections. Postgres becomes an index plus an outbox.
- Meal plans are **not** modelled in atproto. They will be rethought separately.
- Collections reference boxed recipes by record key, so publishing a recipe publicly never rewrites a collection.

Decided by the user: grocery list is not published; week start and timezone stay in Buttery; membership follows the protocol's semantics; a household is an Atmosphere Group with one space, and the group owns the records; new services are acceptable; meal plans stay out of atproto for now; the recipe box and collections should have very little that is not atproto.

Depends on:

- `02-households-and-private-foundation.md` — household spine, `assertMember` chokepoint, the stable household ULID.
- `2026-08-02-create-recipes.md` — the draft/publish seam (`recipe.visibility`, `origin`).
- `2026-08-20-collections.md` — the stale-flag-and-retry pattern this plan reuses as its outbox.
- `docs/research/05-private-vs-public-data.md` — now **out of date**: it says spaces are "2027 earliest".

> **Implementer: log outcomes to `docs/plans/results/2026-12-12-spaces-and-drafts-results.md`.** Create the file when you start milestone 0. Record per milestone: what you built, deviations from this spec (with reasons), commands run, test results, answers to the open questions in section 9, and anything the next milestone's implementer needs. Do not edit this spec to match reality; capture reality in the results doc.

## 0. Instructions for the implementing agent

- Work on branch `feat/household-groups-spaces`. Commit per milestone. Do not merge to `main`.
- Read `AGENTS.md` first, and `docs/CLAUDE_CLOUD.md` if you are a cloud session. Load the `local-dev` skill before touching the dev stack, and `buttery-design-system` + `docs/BRAND.md` + `accessibility-compliance` before any UI.
- Do milestones in order. Milestones 0–6 are the "playable" target. After milestone 6, report; then attempt the stretch milestone (section 8) if time allows. The stretch is best effort: a partial or failed attempt is acceptable as long as the results doc says exactly how far it got.
- **Milestone 0 is a gate.** If the group host cannot be made to work with the local PDS, write down exactly what failed in the results doc and stop. Do not invent a different design.
- Do not run `railway` commands, do not edit DNS, and do not publish any lexicon to a real network. Local dev resolves lexicons from the local PDS (section 8, milestone 0).
- **No feature flag.** This branch is a one-way change: households are groups, and the recipe box and collections write to the household space. Do not add an env var or flag to switch the old behaviour back on, and do not keep the old code path alive beside the new one. Delete tests that only cover replaced behaviour.
- Section 3 lists design decisions already taken. If one turns out to be impossible, record why and choose the nearest alternative named there.
- Never ask for, log, or commit a real account's password, app password, or key. Local test accounts only.
- When something depends on a part of the groups spec that is not settled, say so in the results doc rather than guessing.

**Read before writing any code** (the groups project's own brief for agents is at <https://www.atmospheregroups.org/build/>):

| What                                                                      | Where                                                                                       |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| The groups spec and all 32 `org.atgrp.*` lexicons, one file               | <https://www.atmospheregroups.org/llms-full.txt>                                            |
| The spec as a page; the lexicons one page each                            | <https://www.atmospheregroups.org/spec/>, <https://www.atmospheregroups.org/spec/lexicons/> |
| Reference group host: source, local run, deploy                           | <https://github.com/bluesky-social/group-host>                                              |
| Two example apps: sign in as a group and read it; join a group            | <https://github.com/bluesky-social/group-host/tree/main/examples>                           |
| Every route and XRPC method the host answers, with errors                 | <https://github.com/bluesky-social/group-host/blob/main/docs/reference/api.md>              |
| atproto OAuth and permission requests (a group is asked for the same way) | <https://atproto.com/guides/about-oauth>, <https://atproto.com/guides/permission-requests>  |
| Spaces proposal                                                           | <https://github.com/bluesky-social/proposals/tree/main/0016-permissioned-data>              |

If any of these hosts is blocked in a cloud session, report the blocked host (see `docs/CLAUDE_CLOUD.md`); do not work from memory instead.

---

## 1. Context

### 1.1 What we want

1. A household is an Atmosphere Group. The group has one household space, and the group owns the records in it.
2. The recipe box and collections live in that space. Buttery's Postgres indexes them.
3. Anything stored **only** in Postgres is a **draft**. All existing data is preserved and marked draft; nothing is deleted by a migration.
4. A boxed recipe may link to a public recipe on the open network, may override parts of it for the household, and may carry a household note. None of that leaks into a public record.
5. The UI distinguishes draft, household-only, and public.
6. Buttery defines as few lexicons as possible.

### 1.2 atproto spaces, in brief

atproto.com is canonical; its spaces pages defer to [proposal 0016](https://github.com/bluesky-social/proposals/blob/main/0016-permissioned-data/README.md).

- Public beta since 2026-12-01. A space is `(authority DID, space type NSID, skey)`.
- Each writer has their own per-space repo. Nobody can modify another DID's record.
- Not encrypted — access-controlled only. No relay; readers sync with a short-lived space credential.
- A space type needs a published `"type": "space"` lexicon listing its collections. A PDS grants a `space:` OAuth scope only for a type whose lexicon it can resolve.
- There is no operation that moves a record out of a space. "Publishing" a household recipe means creating a new public record from it.

### 1.3 Atmosphere Groups, in brief

Sources: the [spec](https://tangled.org/atmospheregroups.org/spec) and the reference server [`bluesky-social/group-host`](https://github.com/bluesky-social/group-host) (v0.16.0, 2026-12-23; Rust over SQLite; image at `ghcr.io/bluesky-social/group-host:<version>`).

- **A group is a DID with spaces under it.** A **group host** is the group's PDS, its space host, and its OAuth server. Both spec and server are beta.
- **Every group has three spaces:** `org.atgrp.meta` (name, description, avatar in `org.atgrp.about`; join policy in `org.atgrp.config`), `org.atgrp.members` (roles and memberships), and each member's `org.atgrp.inbox` (invites). Apps add a space per kind of data.
- **Roles are native.** Every group starts with `admin` and `member`. Several admins are allowed; the host refuses to remove the last one.
- **Space access follows roles.** Each space's `org.atgrp.policy` grants per role: `read`, `write` (as yourself, into your own repo), and `permissions` (as the group, into the group's repo).
- **Starting a group:** `org.atgrp.createGroup`, called with service auth from the founder's PDS. Hosts restrict who may start one unless `INVITE_REQUIRED=false`. An app listed in `PROVISIONING_CLIENTS` can instead call `provisionGroup` and receive a session in the same call.
- **Writing as the group:** an app runs ordinary atproto OAuth against the _group's_ DID. The host signs the person in through their own PDS, narrows the scope to what their roles allow, and issues a session whose subject is the group. Writes use `com.atproto.space.*` with the group as the repo. The host re-checks the person's roles.
- **Joining and leaving:** join policy `open`, `approval`, or `invite`; someone with the `admit` permission can create a membership record directly; a member leaves with `org.atgrp.leaveGroup`.
- **Limits:** writes as a group cost points (create 3, update 2, delete 1) against 5000/hour and 35000/day per group; `applyWrites` takes at most 200 writes; 1000 blob uploads/day.
- **Gaps:** no compare-and-swap on space writes (last writer wins); a record written as the group does not name the person who wrote it; no method lists the groups a person belongs to.

### 1.4 The local dev stack today

`services/atproto-dev-env` runs `@atproto/dev-env` 0.8.8: a PDS (`@atproto/pds` 0.7.0) on port 2583 and a PLC directory on 2582. No relay, no AppView.

- The PDS already serves `com.atproto.space.*` and `com.atproto.memberspace.*`. Not yet exercised by Buttery.
- There is **no group host**. It has to be added as a service.
- The groups project states: "Spaces need the spaces alpha builds of the atproto packages. They're on npm under the `alpha` tag, OAuth clients included." Its examples pin `0.0.0-spaces-alpha-20261124235736` for `@atproto/lex`, `@atproto/lex-space`, and `@atproto/oauth-client-node`.
- The group host's own tests run against a spaces alpha build of the PDS (atproto commit `1f510f8e`, 2026-11-24), not the released 0.7.0. Compatibility with 0.7.0 is unproven. **Expect to move the local PDS and Buttery's atproto client packages to the alpha builds.**
- The host's repo has its own all-in-one local world (`just dev`: PDS, PLC, host, console, test accounts). Useful for reading how the pieces are wired; Buttery's stack still needs the host inside its own process-compose project.

### 1.5 Where Buttery is today

- `recipe.visibility` is `draft | private | public`, but no reader distinguishes `draft` from `private`. The client sees one boolean, `unpublished`.
- Household linkage is `household_recipe` (`favorite`, `added_by_did`), with `household_recipe_note` (one shared note per boxed recipe) and `household_recipe_meta` (import and dedupe bookkeeping).
- Collections: `recipe_collection` + `recipe_collection_entry`. Postgres is truth; `exchange.recipe.collection` is a push-only public projection.
- Membership: `household`, `household_member`, `household_invite`, checked by `assertMember` (`server/authz.ts`).
- OAuth: `@atproto/oauth-client-node` ^0.5.25, public client, scope `atproto repo:exchange.recipe.recipe repo:exchange.recipe.collection blob:image/*`. Sessions are stored in `atproto_oauth_session`, keyed by DID. Widening the scope forces every user to sign in again.
- Buttery owns no NSID. The production domain is `buttery.recipes`, so the authority is `recipes.buttery`.

---

## 2. The model

### 2.1 A boxed recipe

Every recipe in a household's box is one `savedRecipe` record in the household space. It has two optional parts:

- `source` — a link to a public `exchange.recipe.recipe` record, in anyone's repo.
- `recipe` — recipe fields held by the household.

| `source` | `recipe` | Meaning                                                                                                                   |
| -------- | -------- | ------------------------------------------------------------------------------------------------------------------------- |
| set      | absent   | A public recipe, saved as-is                                                                                              |
| set      | set      | A public recipe with household **overrides**: each field present in `recipe` replaces the same field of the public record |
| absent   | set      | A **household-only** recipe; `recipe` is the whole recipe                                                                 |

The household's note and favourite sit beside these on the same record.

**Merge rule:** field by field. A field present in `recipe` replaces the public record's field entirely; lists are replaced whole, never spliced. An absent field falls through to the public record.

**Publishing a household-only recipe:** the member's own session creates a public `exchange.recipe.recipe` from the `recipe` part. The note, favourite, and `addedBy` are never copied. Then the group updates the same `savedRecipe`: `source` is set and `recipe` is removed. The record key does not change, so collections are untouched.

### 2.2 Three states

| State         | Stored                                          | Who can read                                      | Glyph       | Label                     |
| ------------- | ----------------------------------------------- | ------------------------------------------------- | ----------- | ------------------------- |
| **Draft**     | Postgres only                                   | Household, through Buttery only                   | `cloud-off` | "Draft — only in Buttery" |
| **Household** | A `savedRecipe` with no `source`                | Household members, through any app they authorise | `house`     | "Household only"          |
| **Public**    | Author's public repo, linked by a `savedRecipe` | Everyone                                          | `globe`     | "Public"                  |

- A public recipe with overrides shows `globe` plus an "Edited for your household" marker.
- Draft → Household does not change the audience. Household → Public does, and keeps today's "hard to undo" confirm.
- Draft is a **transitional** state: content from before this change that the migration script has not moved yet, or a write that has not reached the host. There is no "save as draft" choice.
- `eye-off` is retired as a state glyph.

### 2.3 Who owns what

| Thing                                                                    | Owner                    | Where                                                           |
| ------------------------------------------------------------------------ | ------------------------ | --------------------------------------------------------------- |
| Household name and avatar                                                | The group                | `org.atgrp.about` in the `meta` space                           |
| Members and roles                                                        | The group                | `org.atgrp.membership`, `org.atgrp.role` in the `members` space |
| Recipe box (links, overrides, notes, favourites, household-only recipes) | The group                | `recipes.buttery.savedRecipe` in the household space            |
| Collections                                                              | The group                | `recipes.buttery.collection` in the household space             |
| Public recipes                                                           | The person who published | Their own public repo, as today                                 |

### 2.4 What stays in Buttery

Not atproto, and not called a draft:

- **Meal plan** and **grocery list**. Unchanged by this plan.
- Week start and timezone (`household_preference`), per-member settings, invite link tokens.
- The index of which households a person belongs to (the protocol has no such lookup).
- Import state, dedupe metadata, fetch cache, enrichment, sync bookkeeping, auth and session tables.

---

## 3. Decisions taken

These are settled for the branch. Alternatives are listed so a blocked implementer has a named next choice.

**D1 — A household is an Atmosphere Group.** No fallback design.

**D2 — Buttery runs its own group host.** `ghcr.io/bluesky-social/group-host`, pinned to one version. Locally it is a service in the repo-root `docker-compose.yml`, started by the process-compose stack. Production deployment (a Railway service with a volume and backups) is milestone 9 and not part of the branch build.

**D3 — One household space per group; the group owns every record in it.** Space type `recipes.buttery.household`. Members get `read` and permission to write _as the group_. They do not get `write` as themselves. A member leaving removes nothing.

**D4 — One record per boxed recipe, holding the link, the overrides, and the note.** _(Alternative: household-only recipes as separate `exchange.recipe.recipe` records in the space, with `savedRecipe` pointing at them. More interoperable, but two records and two writes per recipe, and overrides still need their own home.)_

**D5 — The space is the source of truth for the recipe box and collections.** Postgres holds an index of them and an outbox of writes not yet confirmed. If the two disagree after a write is confirmed, the space wins and the index is rebuilt from it.

**D6 — Buttery writes through one group session per household.** An admin authorises Buttery for the group once, during setup. Buttery then writes on behalf of any member after `assertMember` passes. _(Alternative: each member authorises separately. Stricter, but a consent screen per member per household, and background retries cannot act for an offline member.)_

**D7 — Membership is native.** Roles are the group's `admin` and `member`. Buttery's tables mirror them.

**D8 — Once a group exists, every save goes to the household.** Drafts remain only as described in 2.2.

**D9 — Collections reference boxed recipes by record key**, not by a strong reference. Both records are in the same repo in the same space, and the key is stable for the life of the boxed recipe.

**D10 — Namespace `recipes.buttery.*`, flat.** One `_lexicon.buttery.recipes` TXT record, created in milestone 9.

**D11 — Confidential OAuth client in production.** Public-client grants lapse after 14 idle days; a household's group session must not. Local dev stays a loopback (public) client. Milestone 9.

---

## 4. Collaboration and consistency

> **Every household record lives once, in the group's repo. Any member may create, change, or delete it. Buttery writes it as the group.**

- **Buttery serialises edits.** The protocol has no compare-and-swap for space writes. Each write to a record happens under a Postgres row lock on its index row, and the record written is built from the locked row. Two members editing the same collection in Buttery cannot lose each other's edit.
- Another app writing the same record at the same moment can still overwrite. Nothing does today. Records carry `updatedAt` so a later reader can detect it.
- **Deletion is a real delete.** No tombstones.
- **Attribution** is `addedBy` fields that Buttery fills in. Display-only; not proof.
- **Public recipes are not collaborative.** They stay single-author and create-only.

---

## 5. Lexicons

### 5.1 The list

To build now:

| #   | NSID                          | Type   | Purpose                                                                            |
| --- | ----------------------------- | ------ | ---------------------------------------------------------------------------------- |
| 1   | `recipes.buttery.household`   | space  | Declares the household space and the collections allowed in it                     |
| 2   | `recipes.buttery.savedRecipe` | record | A boxed recipe: link, overrides, note, favourite, or a whole household-only recipe |
| 3   | `recipes.buttery.collection`  | record | A named, ordered list of boxed recipes                                             |

Optional, later:

| #   | NSID                            | Type           | Purpose                                             |
| --- | ------------------------------- | -------------- | --------------------------------------------------- |
| 4   | `recipes.buttery.authHousehold` | permission-set | Makes the group consent screen read as one sentence |

Reused, not defined by us:

| NSID                                                             | Used for                                                       |
| ---------------------------------------------------------------- | -------------------------------------------------------------- |
| `org.atgrp.about`                                                | Household name, description, avatar                            |
| `org.atgrp.membership`, `org.atgrp.role`                         | Members and roles                                              |
| `org.atgrp.config`, `org.atgrp.invite`, `org.atgrp.confirmation` | Join policy, invites by handle, roster confirmation            |
| `org.atgrp.policy`                                               | Who may read and write the household space                     |
| `exchange.recipe.recipe`                                         | Public recipes, and the field definitions `savedRecipe` copies |
| `exchange.recipe.collection`                                     | Public collections, unchanged                                  |
| `com.atproto.repo.strongRef`                                     | The link from a boxed recipe to a public recipe                |

Considered and not needed:

| Idea                                | Why not                                                                      |
| ----------------------------------- | ---------------------------------------------------------------------------- |
| Household profile record            | `org.atgrp.about` covers it                                                  |
| Household member record             | `org.atgrp.membership` covers it                                             |
| Separate note record                | Folded into `savedRecipe.note`; Buttery has one shared note per boxed recipe |
| Separate favourite record           | Folded into `savedRecipe.favorite`                                           |
| A recipe lexicon of our own         | `savedRecipe#recipe` copies `exchange.recipe.recipe` fields instead          |
| Meal plan entry                     | Deferred; meal plans are being rethought                                     |
| Grocery list, household preferences | Not published                                                                |

Field limits are deliberately generous: tightening one later is a breaking change.

### 5.2 `recipes.buttery.household` (space type)

```json
{
  "lexicon": 1,
  "id": "recipes.buttery.household",
  "defs": {
    "main": {
      "type": "space",
      "description": "A household's shared recipe box.",
      "key": "literal:self",
      "title": "Buttery household",
      "collections": ["recipes.buttery.savedRecipe", "recipes.buttery.collection"]
    }
  }
}
```

One per group, so the key is `self`. The space is created with this policy (exact permission strings confirmed in milestone 0):

```json
{
  "$type": "org.atgrp.policy",
  "publicRead": false,
  "grants": [
    { "role": "member", "read": true, "write": false, "permissions": ["space:recipes.buttery.household?action=create&action=update&action=delete"] },
    { "role": "admin", "read": true, "write": false, "permissions": ["space:recipes.buttery.household"] }
  ]
}
```

The group's `meta` space is also kept non-public, so a household's name is not world-readable.

### 5.3 `recipes.buttery.savedRecipe`

```json
{
  "lexicon": 1,
  "id": "recipes.buttery.savedRecipe",
  "defs": {
    "main": {
      "type": "record",
      "description": "A recipe in a household's recipe box.",
      "key": "tid",
      "record": {
        "type": "object",
        "required": ["createdAt", "updatedAt"],
        "properties": {
          "source": { "type": "ref", "ref": "com.atproto.repo.strongRef" },
          "recipe": { "type": "ref", "ref": "#recipe" },
          "note": { "type": "string", "maxLength": 100000, "maxGraphemes": 10000 },
          "favorite": { "type": "boolean" },
          "addedBy": { "type": "string", "format": "did" },
          "createdAt": { "type": "string", "format": "datetime" },
          "updatedAt": { "type": "string", "format": "datetime" }
        }
      }
    },
    "recipe": {
      "type": "object",
      "description": "Recipe fields. Every property is optional and copies its definition from exchange.recipe.recipe.",
      "properties": {}
    }
  }
}
```

`#recipe` properties — each copies its type and limits from the same-named property of `exchange.recipe.recipe`, and none is required:

`name`, `text`, `ingredients`, `instructions`, `embed` (→ `exchange.recipe.recipe#imagesEmbed`), `prepTime`, `cookTime`, `totalTime`, `recipeYield`, `keywords`, `nutrition` (→ `exchange.recipe.recipe#nutrition`), `cookingMethod`, `recipeCuisine`, `recipeCategory`, `suitableForDiet`, `attribution` (same union).

Rules the lexicon cannot express, enforced by one validator in `packages/lexicons` (or beside the write path) and unit-tested:

- At least one of `source` and `recipe` is present.
- With no `source`, `recipe` must have `name`, `ingredients`, and `instructions`.
- A unit test asserts `#recipe`'s property names equal `exchange.recipe.recipe`'s, minus `createdAt` and `updatedAt`, so the copy cannot drift silently.

Notes:

- `source` is a strong reference, so it pins the version of the public record that was saved. A newer version upstream is detectable by comparing CIDs.
- The record key is a TID generated when the recipe is boxed. It never changes — not when overrides are added, and not when the recipe is published.
- "The same public recipe saved twice" is prevented by Buttery's index (`household_recipe` primary key), not by the record key.

### 5.4 `recipes.buttery.collection`

```json
{
  "lexicon": 1,
  "id": "recipes.buttery.collection",
  "defs": {
    "main": {
      "type": "record",
      "description": "A named, ordered list of recipes from a household's recipe box.",
      "key": "any",
      "record": {
        "type": "object",
        "required": ["name", "updatedAt"],
        "properties": {
          "name": { "type": "string", "maxLength": 1000, "maxGraphemes": 100 },
          "description": { "type": "string", "maxLength": 30000, "maxGraphemes": 3000 },
          "items": { "type": "array", "maxLength": 2000, "items": { "type": "ref", "ref": "#item" } },
          "createdAt": { "type": "string", "format": "datetime" },
          "updatedAt": { "type": "string", "format": "datetime" }
        }
      }
    },
    "item": {
      "type": "object",
      "required": ["savedRecipe"],
      "properties": {
        "savedRecipe": { "type": "string", "format": "record-key", "description": "Record key of a recipes.buttery.savedRecipe in the same space." },
        "addedBy": { "type": "string", "format": "did" },
        "addedAt": { "type": "string", "format": "datetime" }
      }
    }
  }
}
```

- One record with an ordered `items` array. Array order is the order.
- Record key is the existing collection id. Rail position is not published.
- A collection can still _also_ be published publicly as `exchange.recipe.collection` by one member, as today, including the rule that a public collection may only contain public recipes.

### 5.5 OAuth scopes

- **Personal session** (each user; forces one re-auth): today's scopes, plus permission to call `org.atgrp.createGroup`, `org.atgrp.requestJoin`, and `org.atgrp.leaveGroup` through their PDS, and to read and write their own invite inbox and membership confirmation. Requested as `include:org.atgrp.authParticipate` if that resolves, else as individual scopes.
- **Group session** (one per household): the household space, plus `org.atgrp.authManageBasic` and `org.atgrp.authManageMembers` for the name and membership.

---

## 6. Data model

All migrations via `pnpm --filter @buttery/web db:migrate:new <name>`. No `comment on` prose. Run `db:codegen` after each `db:migrate:up`.

### 6.1 Schema changes

- `recipe.visibility` becomes `draft | public`. **Every `private` row becomes `draft`.** It now means only "has a public record or not". Whether a recipe is household-only is a per-household fact (below).
- New `household_group`: `household_id` (PK), `group_did`, `host`, `state` (`active | needs_reauth`), `authorized_by_did`, `created_at`. Every household created on this branch gets a row at creation. A household with no row predates the change and is waiting for the migration script (section 6.5): everything it owns is a draft.
- `household_recipe` gains `rkey`, `record_cid`, `publish_state` (`draft | stale | synced`, default `draft`), and `overrides` (`jsonb`, null when there are none; shape = `savedRecipe#recipe`).
- `recipe_collection` gains `space_cid` and `publish_state`. Its existing `uri`/`cid`/`record_stale` keep meaning the _public_ projection.
- `household_member.role` mirrors the group role once a group exists.
- The group's OAuth session is stored in the existing `atproto_oauth_session` table, keyed by the group's DID. No new token table.
- `household_recipe_note`, `household_recipe_meta`, `recipe_collection_entry`: no schema change. Note and entries are now index copies of record content; meta stays Buttery-only.
- `meal_plan_entry`, `grocery_item`, `household_preference`: **no change.**

`publish_state`: `draft` = never written to the space; `stale` = a write is owed; `synced` = the index matches the record.

**Displayed state** of a recipe in a household, computed in one place: `public` if the recipe has a public record; else `household` if `household_recipe.publish_state` is not `draft`; else `draft`.

**Preservation guarantee:** the migration is additive plus one relabel. After it runs, every existing row reads exactly as before. A `*.db.test.ts` asserts row counts and content hashes are unchanged.

### 6.2 Write path

Every write to the box or a collection, for a household that has a group:

1. Postgres transaction: lock the index row, apply the change, set `publish_state = 'stale'`.
2. Build the record from the row and write it as the group (`com.atproto.space.putRecord` / `deleteRecord`, repo = group DID).
3. Set `publish_state = 'synced'` and store the CID.

A failed step 2 leaves the row `stale`. Any later request from any member of that household retries stale rows first. The user sees their change immediately and a "not yet saved to household" marker until it syncs.

- All of this lives in `services/web/src/server/` behind one module (for example `server/household-space.ts`) that owns "restore group session, build record, write, mark synced". No other file calls the group host for box or collection data.
- `assertMember` remains the single authorisation check before any group write.
- **Household-only recipe content** stays in `recipe` and its child tables, as drafts do today. The record's `recipe` part is built from those rows.
- **Images:** a household-only recipe's images are uploaded as blobs to the group's repo in the space (milestone 0 confirms how).

### 6.3 Read path

- Reads come from Postgres. One pure module (for example `lib/recipes/merge.ts`) applies `overrides` on top of the indexed public recipe, following the rule in 2.1. Every household-scoped recipe reader goes through it.
- **Allergen and diet labels:** enrichment is computed per recipe from the unmodified recipe. If a household's overrides change `ingredients`, the derived allergen and diet labels for that household view are **hidden**, with a line saying they are unavailable for an edited recipe. Never show labels computed from ingredients the household has changed.
- Searches, grocery-list building, and meal-plan display use the merged recipe.

### 6.4 Setup, joining, leaving

- **Setup happens when a household is created.** The creator becomes the group's first admin. Buttery calls `org.atgrp.createGroup` with service auth from the admin's PDS (handle derived from the household ULID, never the name), then sends the admin through OAuth against the new group's DID. With the group session it sets `about.displayName`, sets join policy `invite`, and creates the household space with the policy in 5.2. If any step fails, household creation fails as a whole and says why; there is no half-set-up household.
- **Invite links stay.** Redeeming Buttery's existing invite link creates the membership record as the group. Tokens and expiry stay in `household_invite`.
- **Leave:** `org.atgrp.leaveGroup` from the member's personal session. The last admin cannot leave; the host refuses and Buttery says why.
- **Remove, promote, demote:** membership record writes as the group, admin-only in Buttery.
- **If the authorising admin leaves or is demoted**, the group session may stop working. The household goes to `needs_reauth`; any admin can re-authorise. Writes queue as `stale` meanwhile.

### 6.5 Existing households (stretch: migration script)

Households that predate this change have no group. Until they are migrated:

- They stay readable, and all their content shows as draft.
- Writes to their box and collections still land in Postgres, with `publish_state = 'draft'` and no call to the group host. This is the one place the write path skips step 2 of 6.2; it is not a switch, and it disappears once every household is migrated.
- Membership for them works from the Postgres tables, as before.

The migration script (`pnpm --filter @buttery/web migrate:households`, name at the implementer's choice) is run by an operator, later, and is **best effort**:

- For each household with no `household_group` row: start a group on behalf of an owner, create the household space, write a membership record for every member (owners as `admin`, the rest as `member`), then write every boxed recipe and collection to the space and mark the rows `synced`.
- **It cannot be fully unattended.** Starting a group and authorising Buttery for it both need an owner's live atproto session carrying the new scopes. The script uses an owner's stored session when one exists and is sufficient; otherwise it skips the household and lists it, and that household is finished the next time an owner signs in. Milestone 0, question 3, decides whether `provisionGroup` removes the second consent step.
- Resumable and idempotent: a second run picks up where the first stopped and never writes a record twice.
- Rate-bound: one create costs 3 points against 5000 an hour, so about 1600 recipes an hour per household. Chunk at ≤ 200 writes per `applyWrites`.
- `--dry-run` reports what it would do per household without calling the host.
- It never deletes or rewrites Postgres content.

---

## 7. UI

Semantic tokens only. Update `docs/BRAND.md` and the design-system skill for the new glyphs and states, then run `/design-sync`.

### 7.1 Visibility vocabulary

- Replace the DTO boolean `unpublished` with `visibility: "draft" | "household" | "public"`, plus `edited: boolean` (has overrides) and `pending: boolean` (`publish_state = 'stale'`).
- One shared `VisibilityBadge` in `components/ui/`, replacing the three hand-rolled pills (`DetailPane.tsx`, `PlanEntryCard.tsx`, `PreviewDialog.tsx`).
- Icons carry an `aria-label`; state is never colour-only.

### 7.2 Surfaces

| Surface                                     | Change                                                                                                                                                          |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ledger row (`RecipeLedger.tsx`)             | Three-state glyph in place of `EyeOff`                                                                                                                          |
| Smart scopes (`collections/scope.ts`)       | "Unpublished" → "Drafts"; add "Household only" and "Public"                                                                                                     |
| Recipe detail (`DetailPane.tsx`)            | Pill: "Draft · Save to household", "Household only · Make public", or "Public". "Edited for your household" marker with "Show original" and "Reset to original" |
| Recipe edit                                 | For a household-only recipe: edits the recipe. For a public recipe: edits become overrides (milestone 7)                                                        |
| Create form (`RecipeForm.tsx`)              | Primary "Save to {householdName}"; secondary "Save & publish publicly" (keeps its confirm). No "Save as draft"                                                  |
| Import done (`ImportDoneScreen.tsx`)        | Imports go to the household when it has a group; otherwise "They're drafts — only in Buttery"                                                                   |
| Collections                                 | Row shows state; edit dialog distinguishes household from public                                                                                                |
| Household settings (`households.index.tsx`) | "Household account" section: status, handle, re-authorise action, members with promote/demote                                                                   |
| Meal plan, grocery                          | **No change** beyond using the merged recipe                                                                                                                    |

### 7.3 Setup

- The create-household flow carries a one-time disclosure: the household gets its own account, hosted by Buttery; who can read it; that it is private but **not encrypted**; and that the household can move elsewhere. Never use "encrypted" as a promise.
- Re-authorisation reuses `AtprotoReauthDialog` and the `AtprotoScopeError` → `reauth_required` path.

---

## 8. Milestones

Tests per milestone: unit tests for pure modules; `*.db.test.ts` for schema and server-function behaviour (`pnpm test:db`); browser verification at `http://127.0.0.1:3000`.

- **M0 — Local stack and spike (gate).**
  - Add the group host to `docker-compose.yml` and the process-compose stack: `PLC_URL` → the local PLC, an `http` `PUBLIC_URL` (test-network mode), `DID_WEB_SCHEME=http`, `HANDLE_RESOLVERS` → the local PDS, `INVITE_REQUIRED=false`, `RATE_LIMITS=off`. Persist its data under `.dev-data/`.
  - In `services/atproto-dev-env`: seed a second account; publish the `recipes.buttery.*` and `org.atgrp.*` space-type lexicons as `com.atproto.lexicon.schema` records from a dev account and set the PDS's lexicon authority to that DID (the group host's own `harness/pds.mjs` does exactly this).
  - Write a throwaway script that: starts a group, signs in as the group, creates the household space, adds the second member, writes and edits one `savedRecipe` as the group on behalf of each member, uploads an image blob, reads everything back, and has the member leave.
  - Package versions: start from the `alpha`-tagged atproto packages the groups project names (check `npm view <pkg> dist-tags`), for the client packages and, if one is published, for `@atproto/dev-env`/`@atproto/pds`. If no alpha dev-env is on npm, build the PDS from the atproto commit the host pins (`harness/alpha.sh` in its repo shows how). Also try the released PDS 0.7.0 once, and record which combinations worked — the released one is preferred if it works.
  - Alpha packages are for this branch only. Pin exact versions; note in the results doc every package moved to an alpha build, so milestone 9 can revisit them.
  - Answer every question in section 9.
- **M1 — Lexicons.** Author 5.2–5.4 in `packages/lexicons/lexicons/`, vendor the `org.atgrp.*` lexicons used, codegen, validator and drift test from 5.3. Read `lexicons/PATCHES.md` first.
- **M2 — Schema and draft relabel.** Section 6.1 migrations, `visibility` DTO, displayed-state function, `VisibilityBadge`, scopes, copy. Existing content shows as Draft or Public.
- **M3 — Client and sessions.** Move `@atproto/oauth-client-node` (and `@atproto/lex`, `@atproto/lex-space` as needed) to the versions milestone 0 proved; new personal scope and re-auth; group session authorise/restore/revoke.
- **M4 — Household setup and membership.** `household_group`, group creation inside household creation, membership mirror, invite-link redemption, leave, remove, promote/demote, name sync, `needs_reauth`.
- **M5 — Recipe box.** The write path in 6.2 for save, unsave, favourite, note, household-only create and edit; publish publicly (2.1).
- **M6 — Collections.** Household collections as group records. **Report here before going further.**
- **Stretch — Migration script (best effort).** The script in section 6.5, with a dry-run mode and a test against seeded pre-change data. Attempt only after milestone 6 is committed and reported. Do not let it change the design of milestones 0–6.
- **M7 — Overrides.** Edit a public recipe for the household; merge module wired into every reader; label suppression (6.3); "show original" and "reset".
- **M8 — Inbound sync.** A `group-sync` queue folder in `services/pipeline/src/queues/` that rebuilds the index from the space and picks up membership or name changes made in other apps.
- **M9 — Production.** Group host service in `.railway/railway.ts` with a volume and backups; confidential OAuth client; `_lexicon.buttery.recipes` TXT and lexicon publish; recovery-key prompt for admins; AGENTS.md and research-doc updates. **Needs the user's explicit go-ahead; not part of the branch build.**

---

## 9. Open questions for milestone 0

1. Which package set works: released (PDS 0.7.0, `@atproto/dev-env` 0.8.8) or the `alpha`-tagged builds? Do the alpha client packages break anything Buttery already does (public recipe publish, `@atproto/lex` codegen in `packages/lexicons`)?
2. Can a loopback OAuth client on plain `http` sign in as a group on a local host? The host's own console needed `https` at a hostname; its test apps appear to run on `http://localhost`.
3. The group session: is it tied to the admin who authorised it, how long does it live, and what exactly happens when that admin leaves or is demoted? Is `provisionGroup` worth using instead of `createGroup` + OAuth?
4. Exact permission strings for the policy in 5.2, and whether `member` needs anything else to write as the group.
5. Does the host validate records against our lexicons, and does it accept a `com.atproto.repo.strongRef` pointing at a public `at://` URI from inside a space record?
6. Blob upload inside a space for recipe images, and how those images are served to members' browsers.
7. How to list a space's records and detect changes (for M8): polling, or a notify hook.
8. What the group consent screen says with direct scopes.
9. Host operations to expect in M9: backup and restore of its SQLite files, upgrading between versions.

---

## 10. Out of scope

- Meal plans and the grocery list in atproto.
- Editing or deleting published public recipes; public → household demotion.
- Keeping a full copy of a public recipe in the space in case its author deletes it. (The Postgres index keeps the last version seen, as today.)
- Enrichment that understands household overrides.
- End-to-end encryption.
- Per-member group sessions and custom roles.
- Hosting groups for other apps.

---

## 11. Acceptance (milestones 0–6)

- [ ] The results doc exists, covers every milestone built, and answers section 9.
- [ ] `pnpm dev` (or `process-compose up --detached`) brings up the group host alongside the existing stack.
- [ ] `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm --filter @buttery/web test:db` pass. No flag or env var switches the old behaviour back on.
- [ ] After the migrations, every pre-existing row is present, unchanged in content, and reports as draft or public.
- [ ] Creating a household locally creates its group and household space; a second account can join by invite link and both can write.
- [ ] A household from before the change still opens, and its content shows as draft.
- [ ] Saving a public recipe creates a `savedRecipe` with `source`; creating a household recipe creates one with `recipe` and no `source`; both are readable back from the group host.
- [ ] A note or favourite set by one member is visible to another and is stored on the `savedRecipe`.
- [ ] Publishing a household-only recipe creates a public record containing no note, sets `source` on the same `savedRecipe`, and leaves collections unchanged.
- [ ] Two members editing the same collection both see both edits, and the group's repo holds one record for it.
- [ ] A member leaving removes no content.
- [ ] Draft, household-only, and public are distinguishable without relying on colour. No copy claims encryption.
