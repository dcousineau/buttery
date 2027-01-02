/**
 * What the group host can answer, as typed errors. Pure: the calls that throw
 * these are in `group-host.ts`.
 */

/** Any refusal or failure from the group host. `error` is its XRPC error name. */
export class GroupHostError extends Error {
  /** HTTP status, or 0 when the host could not be reached. */
  readonly status: number;
  readonly error: string;
  constructor(status: number, error: string, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
    this.status = status;
    this.error = error;
  }
}

/**
 * Buttery is no longer signed in as this group: the owner who authorised it left,
 * was removed or ended the grant, or the grant lapsed. An owner must authorise again.
 */
export class GroupSessionLostError extends GroupHostError {}

/**
 * The session works, but not for this: the owner who authorised it no longer holds
 * the role the write needs, or the grant is narrower than `GROUP_SCOPE`.
 */
export class GroupForbiddenError extends GroupHostError {}

/** Refused: the group would be left without an admin. */
export class LastAdminError extends GroupHostError {}

/** Read `{ error, message }` from a response body that may not be JSON. */
export function parseHostErrorBody(status: number, text: string): { error: string; message: string } {
  try {
    const body = JSON.parse(text) as { error?: unknown; message?: unknown } | null;
    if (body && typeof body.error === "string") {
      return { error: body.error, message: typeof body.message === "string" ? body.message : body.error };
    }
  } catch {
    // Not JSON: a proxy's error page, or an empty body.
  }
  return { error: "Unknown", message: `The group host answered ${status}.` };
}

/** The typed error for a failed call made with a person's own service auth. */
export function personHostError(status: number, text: string): GroupHostError {
  const { error, message } = parseHostErrorBody(status, text);
  return new (error === "LastConfigurer" ? LastAdminError : GroupHostError)(status, error, message);
}

/** The typed error for a failed call made with the group's session. */
export function groupCallError(status: number, text: string): GroupHostError {
  const { error, message } = parseHostErrorBody(status, text);
  // A stale DPoP nonce is also a 401, and says nothing about the grant.
  if (status === 401 && error !== "use_dpop_nonce") return new GroupSessionLostError(status, error, message);
  // `Forbidden` also refuses a write for what it carries (a blob of a type the
  // space won't take); only `missing <action>` says the roles fell short.
  const lacksRole = error === "Forbidden" && message.startsWith("missing ");
  if (status === 403 && (lacksRole || error === "ScopeMissing")) return new GroupForbiddenError(status, error, message);
  return personHostError(status, text);
}
