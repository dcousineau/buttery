/**
 * What a household may call its account. Pure, and shared by the form and the
 * server.
 *
 * A group's handle is one label under its host's domain: letters, digits and
 * hyphens, 63 at most, not starting or ending with a hyphen. The rules are checked
 * here because the host's own check (`checkAddress`) calls a label free that
 * `createGroup` then refuses, such as `a_b`. Which labels are taken or held back
 * is for the host to say.
 */

export const HANDLE_LABEL_MAX = 63;

/** Suggestions stay well inside the limit: long enough to know, short enough to read. */
const SUGGESTION_MAX = 30;

/** For a name with nothing in it a handle can hold, such as one in Japanese. */
const FALLBACK = "household";

/** A label made from the household's name. Empty only for a blank name. */
export function suggestHandleLabel(name: string): string {
  if (name.trim() === "") return "";
  const slug = name
    .normalize("NFKD")
    .toLowerCase()
    // Accents, and apostrophes: "Zoë's" is "zoes", not "zoe-s".
    .replaceAll(/[\p{M}'’‘`]/gu, "")
    .replaceAll("&", " and ")
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-|-$/g, "");
  return shorten(slug) || FALLBACK;
}

/** Cut to size, between words when that leaves something worth reading. */
function shorten(slug: string): string {
  if (slug.length <= SUGGESTION_MAX) return slug;
  const cut = slug.slice(0, SUGGESTION_MAX + 1);
  const lastWord = cut.lastIndexOf("-");
  return cut.slice(0, lastWord >= SUGGESTION_MAX / 2 ? lastWord : SUGGESTION_MAX).replace(/-$/, "");
}

/** What someone typed, as the host would read it. */
export function normalizeHandleLabel(typed: string): string {
  return typed.trim().replace(/^@/, "").toLowerCase();
}

/** Why the host could never accept this label, for the person who typed it. Null when it could. */
export function handleProblem(label: string): string | null {
  if (label === "") return "Pick a handle.";
  if (!/^[a-z0-9-]+$/.test(label)) return "Not allowed: use only letters a–z, numbers and hyphens.";
  if (label.startsWith("-") || label.endsWith("-")) return "Not allowed: it can’t start or end with a hyphen.";
  if (label.length > HANDLE_LABEL_MAX) return `Not allowed: it can be at most ${HANDLE_LABEL_MAX} characters.`;
  return null;
}

/** For a server function's input: the label, or an error that says what is wrong with it. */
export function parseHandleLabel(typed: unknown): string {
  const label = normalizeHandleLabel(typeof typed === "string" ? typed : "");
  const problem = handleProblem(label);
  if (problem) throw new Error(problem);
  return label;
}
