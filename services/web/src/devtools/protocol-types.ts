/**
 * The wire shape of the "Recipe Protocol" devtools panel: the atproto records
 * that make one recipe a household recipe, and how they refer to each other.
 *
 * Like `types.ts`, this lives beside the panel so the server helper
 * (`server/recipe-protocol-debug.ts`) and the panel agree without importing
 * each other. Dev-only, gated the same two ways.
 */

/** JSON as it crosses the wire. `unknown` would fail createServerFn's serializability check. */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue | undefined };

export type ProtocolNodeKind = "group" | "membership" | "space" | "collection" | "saved-recipe" | "public-recipe";

/**
 * - `present`: the record was read back from where it lives.
 * - `pending`: Postgres holds a change the record does not have yet.
 * - `absent`: there is no such record, and that is a normal state (a draft, a recipe never published).
 * - `error`: there should be one, and reading it failed.
 */
export type ProtocolNodeState = "present" | "pending" | "absent" | "error";

export interface ProtocolNode {
  id: string;
  kind: ProtocolNodeKind;
  /** The record's collection NSID, or the space type for a space. */
  type: string;
  name: string;
  /** The repo the record lives in: the group's DID, or the author's. */
  did: string | null;
  /** Where it lives, in words: "Group host · household space", "Author's repo · public". */
  where: string;
  state: ProtocolNodeState;
  /** One line saying why it is in that state. */
  stateNote: string;
  /** `at://` or `at:space/` address, when there is one. */
  address: string | null;
  /** The record as the host or the network index holds it. */
  record: JsonValue | null;
  /** Set when reading `record` failed. */
  recordError: string | null;
  /** What Buttery's Postgres index says about it. */
  index: JsonValue | null;
}

export interface ProtocolEdge {
  from: string;
  to: string;
  label: string;
  /** A relation that would exist if the target did: drawn dashed. */
  missing: boolean;
}

export interface RecipeProtocolPayload {
  recipeId: string;
  /** False when the id is no recipe in the caller's household box. */
  found: boolean;
  nodes: ProtocolNode[];
  edges: ProtocolEdge[];
  warnings: string[];
}
