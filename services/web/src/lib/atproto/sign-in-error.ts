/**
 * What the sign-in page says when sign-in cannot start.
 *
 * The OAuth client's own messages ("Invalid status code from resolveHandle
 * method") are written for developers, so none of them reaches the page: each
 * failure is sorted into one of a few plain sentences. The raw error still goes
 * to the server log.
 */

/** A refusal Buttery itself wrote, safe to show as it stands. */
export class SignInRefusal extends Error {}

export const HANDLE_NOT_FOUND = "We can't find that handle. Check the spelling and try again.";
export const HANDLE_MALFORMED = "That doesn't look like a handle. A handle looks like alice.bsky.social.";
export const SIGN_IN_UNAVAILABLE = "Could not start sign-in. Try again in a moment.";

/** Every message in an error and the causes under it, joined. */
function allMessages(err: unknown): string {
  const parts: string[] = [];
  for (let at = err, depth = 0; at instanceof Error && depth < 5; at = at.cause, depth++) parts.push(at.message);
  return parts.join(" | ").toLowerCase();
}

export function signInFailureMessage(err: unknown): string {
  if (err instanceof SignInRefusal) return err.message;
  const text = allMessages(err);
  if (/invalid handle|invalid did|must be a valid|is not a valid/.test(text)) return HANDLE_MALFORMED;
  // The handle is well formed but nothing answers for it: no such account, or
  // its domain does not point at one.
  if (/resolvehandle|resolve handle|resolve identity|does not resolve|unable to resolve|not found|did document/.test(text)) return HANDLE_NOT_FOUND;
  return SIGN_IN_UNAVAILABLE;
}
