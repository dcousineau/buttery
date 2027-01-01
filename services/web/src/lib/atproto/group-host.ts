import { isExpectedSessionError } from "@atproto/oauth-client";
import { GroupHostError, GroupSessionLostError, groupCallError, personHostError } from "./group-host-errors";
import { resolveGroupHostUrl, xrpcPath } from "./group-host-url";
import { getAtprotoOAuthClient, isLoopback } from "./oauth-node";
import { AtprotoScopeError, asScopeError } from "./recipe-writes";
import { GROUP_SCOPE, type PersonHostMethod } from "./scopes";

/**
 * The group host, server-only: every call Buttery makes to it goes through here.
 *
 * Two kinds of caller:
 * - **A person** ({@link callHostAsPerson}): their PDS signs a one-minute token for
 *   one host method, from the OAuth session Buttery already holds for them.
 * - **A household's group** ({@link callAsGroup}): an OAuth session whose subject is
 *   the group, kept in `atproto_oauth_session` beside the personal ones.
 *
 * Nothing here knows about households or Postgres rows. Household code calls the
 * group through `server/household/group.ts`, which also records a lost session.
 */

const HOST_TIMEOUT_MS = 30_000;

export function groupHostUrl(): string {
  return resolveGroupHostUrl(process.env.GROUP_HOST_URL, isLoopback);
}

async function hostFetch(path: string, init?: RequestInit): Promise<Response> {
  const url = `${groupHostUrl()}${path}`;
  try {
    return await fetch(url, { signal: AbortSignal.timeout(HOST_TIMEOUT_MS), ...init });
  } catch (err) {
    throw new GroupHostError(0, "Unreachable", "The household account server can’t be reached right now.", { cause: err });
  }
}

async function readJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  return (text ? JSON.parse(text) : null) as T;
}

export interface GroupHostDescription {
  /** The host's own DID, the audience of every service-auth token. */
  did: string;
  /** The suffix a group handle lives under, with its leading dot. */
  handleDomain: string;
}

let description: Promise<GroupHostDescription> | undefined;

/** The host's identity, asked once per process. A failed ask is not remembered. */
export function describeGroupHost(): Promise<GroupHostDescription> {
  description ??= (async () => {
    const res = await hostFetch(xrpcPath("com.atproto.server.describeServer"));
    if (!res.ok) throw personHostError(res.status, await res.text());
    const body = await readJson<{ did: string; availableUserDomains: string[] }>(res);
    return { did: body.did, handleDomain: body.availableUserDomains[0] };
  })().catch((err: unknown) => {
    description = undefined;
    throw err;
  });
  return description;
}

/**
 * Have a person's PDS sign a token for one host method.
 *
 * A grant older than the `rpc:` scopes is refused with 403 `ScopeMissingError`,
 * `Missing required scope "rpc:<method>?aud=<host did>"`. A session the PDS no
 * longer honours needs the same remedy — signing in again — so both become
 * `AtprotoScopeError`.
 */
async function mintServiceAuth(did: string, nsid: PersonHostMethod): Promise<string> {
  const { did: aud } = await describeGroupHost();
  let res: Response;
  try {
    const session = await getAtprotoOAuthClient().restore(did);
    res = await session.fetchHandler(xrpcPath("com.atproto.server.getServiceAuth", { aud, lxm: nsid }));
  } catch (err) {
    if (isExpectedSessionError(err)) throw new AtprotoScopeError(null);
    throw err;
  }
  if (!res.ok) {
    const failure = personHostError(res.status, await res.text());
    if (res.status === 401) throw new AtprotoScopeError(null);
    throw asScopeError(failure) ?? new Error(`Your account’s server refused to sign for ${nsid}: ${failure.message}`, { cause: failure });
  }
  return (await readJson<{ token: string }>(res)).token;
}

/**
 * Throw `AtprotoScopeError` unless this person's grant covers every method in
 * `nsids`. Call it before a flow whose first step cannot be undone.
 */
export async function assertPersonMayCall(did: string, nsids: readonly PersonHostMethod[]): Promise<void> {
  for (const nsid of nsids) await mintServiceAuth(did, nsid);
}

/** Call a host procedure as a person. */
export async function callHostAsPerson<T = unknown>(did: string, nsid: PersonHostMethod, input: Record<string, unknown>): Promise<T> {
  const token = await mintServiceAuth(did, nsid);
  const res = await hostFetch(xrpcPath(nsid), {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw personHostError(res.status, await res.text());
  return readJson<T>(res);
}

/**
 * Sign Buttery in as a group, approved by one of its admins, and store the session.
 *
 * Ordinary atproto OAuth against the group's DID, except that no browser visits
 * the host's approval page: Buttery approves its own request with the admin's
 * service auth. The host records the grant as that admin's, and re-checks their
 * roles at every write. Replaces any session already stored for the group.
 */
export async function authorizeGroupSession(groupDid: string, approverDid: string): Promise<void> {
  const client = getAtprotoOAuthClient();
  const requestUri = (await client.authorize(groupDid, { scope: GROUP_SCOPE })).searchParams.get("request_uri");
  if (!requestUri) throw new GroupHostError(0, "NoRequestUri", "The group host did not accept the sign-in request.");
  const { redirectUrl } = await callHostAsPerson<{ redirectUrl: string }>(approverDid, "org.atgrp.internal.approveAuthorization", { requestUri, group: groupDid });
  const { session } = await client.callback(new URL(redirectUrl).searchParams);
  if (session.did !== groupDid) {
    await session.signOut();
    throw new Error(`Signed in as ${session.did} instead of the group ${groupDid}.`);
  }
}

/**
 * Whether a new group may have this handle: nobody on the host has it, and the host
 * does not hold it back. Anyone may ask. The host does not say whether the handle is
 * well formed; `lib/household-handle.ts` does.
 */
export async function isAddressFree(address: string): Promise<boolean> {
  const res = await hostFetch(xrpcPath("org.atgrp.internal.checkAddress", { address }));
  if (!res.ok) throw personHostError(res.status, await res.text());
  return (await readJson<{ available: boolean }>(res)).available;
}

/** The account on the host with this handle, or null when there is none. */
export async function findGroupByHandle(handle: string): Promise<string | null> {
  const res = await hostFetch(xrpcPath("com.atproto.identity.resolveHandle", { handle }));
  const text = await res.text();
  if (res.ok) return (JSON.parse(text) as { did: string }).did;
  const failure = personHostError(res.status, text);
  if (failure.error === "HandleNotFound") return null;
  throw failure;
}

/** The group's stored session, refreshed if it is about to expire. */
export async function restoreGroupSession(groupDid: string) {
  try {
    return await getAtprotoOAuthClient().restore(groupDid);
  } catch (err) {
    if (isExpectedSessionError(err)) throw new GroupSessionLostError(401, "invalid_token", "Buttery is no longer signed in as this group.", { cause: err });
    throw new GroupHostError(0, "Unreachable", "The household account server can’t be reached right now.", { cause: err });
  }
}

/** End the group's grant and forget its session. Does nothing when there is none. */
export async function revokeGroupSession(groupDid: string): Promise<void> {
  await getAtprotoOAuthClient().revoke(groupDid);
}

/**
 * Raw request as the group, for bodies that are not JSON (blobs). Throws the typed
 * error for any non-2xx answer. `init.body` must not be a stream: a refused token
 * is refreshed and the request sent again.
 */
export async function fetchAsGroup(groupDid: string, path: `/${string}`, init?: RequestInit): Promise<Response> {
  const session = await restoreGroupSession(groupDid);
  let res: Response;
  try {
    res = await session.fetchHandler(path, { signal: AbortSignal.timeout(HOST_TIMEOUT_MS), ...init });
  } catch (err) {
    if (isExpectedSessionError(err)) throw new GroupSessionLostError(401, "invalid_token", "Buttery is no longer signed in as this group.", { cause: err });
    throw new GroupHostError(0, "Unreachable", "The household account server can’t be reached right now.", { cause: err });
  }
  if (!res.ok) throw groupCallError(res.status, await res.text());
  return res;
}

export type GroupCall = { input: Record<string, unknown>; params?: undefined } | { params: Record<string, string>; input?: undefined };

/** Call an XRPC method as the group: a procedure when given `input`, else a query. */
export async function callAsGroup<T = unknown>(groupDid: string, nsid: string, call: GroupCall): Promise<T> {
  const res = await fetchAsGroup(
    groupDid,
    xrpcPath(nsid, call.params),
    call.input ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(call.input) } : undefined,
  );
  return readJson<T>(res);
}
