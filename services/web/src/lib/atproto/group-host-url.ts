/** The group host in the local dev stack (docker-compose.yml). */
const LOCAL_GROUP_HOST = "http://localhost:2600";

/**
 * The group host's origin. Only a local app may leave `GROUP_HOST_URL` unset: a
 * deployed one with no host configured must fail, not guess.
 */
export function resolveGroupHostUrl(configured: string | undefined, isLocalApp: boolean): string {
  if (configured) return new URL(configured).origin;
  if (isLocalApp) return LOCAL_GROUP_HOST;
  throw new Error("GROUP_HOST_URL is not set. Households need a group host.");
}

/** `/xrpc/<nsid>?<params>`, relative to whichever server answers it. */
export function xrpcPath(nsid: string, params?: Record<string, string>): `/${string}` {
  return `/xrpc/${nsid}${params ? `?${new URLSearchParams(params).toString()}` : ""}`;
}
