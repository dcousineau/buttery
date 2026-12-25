import { HOUSEHOLD_SPACE_NSID } from "@buttery/lexicons/household";

/**
 * The OAuth scopes Buttery asks for. Pure strings, so they can be unit-tested
 * without a database; `oauth-node.ts` builds the client from them.
 *
 * Buttery signs in as two kinds of account, each with its own scope:
 *
 * **A person** ({@link PERSONAL_SCOPE}), at their own PDS. Deliberately the
 * narrowest set that covers what the app does as that person:
 *
 * - `atproto`               — base identity scope; required, grants no writes.
 * - `repo:exchange.recipe.recipe` — create/update/delete recipe records only.
 * - `repo:exchange.recipe.collection` — create/update/delete collection records
 *   only. No other collection in the user's repo is reachable with this grant.
 * - `blob:image/*`          — upload image blobs (recipe hero photos). Wildcard
 *   because an imported hero can be jpeg/png/webp/avif and we don't know which
 *   until we fetch it.
 * - `rpc:<method>?aud=*`    — have the PDS sign a short-lived token naming this
 *   person, good for one method of a group host. One per method a person calls
 *   ({@link PERSON_HOST_METHODS}). `aud=*` because the client metadata is one
 *   static document and the host's DID is only known by asking the host.
 *
 * **A household's group** ({@link GROUP_SCOPE}), at the group host. The host
 * narrows it to what the approving owner's roles hold.
 *
 * - `space:recipes.buttery.household` — records in the household space.
 * - `…?manage=create&…`     — create that space, and change or delete it.
 * - `blob:image/*`          — images for household-only recipes.
 * - `include:org.atgrp.authManageAdmin` — the group's name and memberships.
 *
 * `atproto` alone authorizes *no* repo write, *no* blob upload and *no* host
 * call: the PDS answers 403 `Missing required scope "…"`. Widening the personal
 * scope invalidates every existing grant — refresh tokens can't upgrade scope,
 * so users must re-authorize. Callers detect that 403 and prompt for it; see
 * `AtprotoScopeError` in recipe-writes.ts.
 */

/** Every group-host method Buttery calls as a person. */
export const PERSON_HOST_METHODS = [
  "org.atgrp.internal.createGroup",
  "org.atgrp.internal.approveAuthorization",
  "org.atgrp.internal.deleteGroup",
  "org.atgrp.requestJoin",
  "org.atgrp.leaveGroup",
] as const;

export type PersonHostMethod = (typeof PERSON_HOST_METHODS)[number];

export const PERSONAL_SCOPE = [
  "atproto",
  "repo:exchange.recipe.recipe",
  "repo:exchange.recipe.collection",
  "blob:image/*",
  ...PERSON_HOST_METHODS.map((method) => `rpc:${method}?aud=*`),
].join(" ");

export const GROUP_SCOPE = [
  "atproto",
  `space:${HOUSEHOLD_SPACE_NSID}`,
  `space:${HOUSEHOLD_SPACE_NSID}?manage=create&manage=update&manage=delete`,
  "blob:image/*",
  "include:org.atgrp.authManageAdmin",
].join(" ");

/**
 * What the client metadata declares: everything either sign-in may ask for. An
 * authorize request may only narrow the declared scope, never widen it.
 */
export const CLIENT_SCOPE = [...new Set(`${PERSONAL_SCOPE} ${GROUP_SCOPE}`.split(" "))].join(" ");
