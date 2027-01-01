/**
 * The wire DTOs — every payload that crosses the client↔server boundary.
 *
 * These used to be declared beside the `createServerFn` that returned them, which
 * made "what does the client actually receive" a question you answered by reading
 * `src/server/**`. Offline mode needs the opposite arrangement: the client caches
 * these shapes in IndexedDB, versions them (`CACHE_SCHEMA_VERSION`), and must be
 * able to talk about them without importing a server module at all. So the types
 * live here and **the server imports them from here** (offline plan §4.3, §7).
 *
 * Nothing in this file imports anything server-side, by construction: it is types
 * only, plus the two client-safe unions (`Aisle`, `PlanDate`, …) the payloads are
 * built from. When the API service in §7 is extracted, this file is what gets
 * promoted to `@buttery/api-types` — unchanged.
 *
 * Rule of thumb for what belongs here: if a value of the type is ever serialized
 * over `/_serverFn/*`, it is a wire DTO. Inputs that only ever exist server-side
 * (query row shapes, validator internals) stay where they are.
 */

import type { Aisle } from "@buttery/food/aisles";
import type { UnitDim } from "@buttery/food/units";
import type { MealSlot, PlanDate } from "#/lib/plan/week";
import type { RecipeRecordInput } from "#/lib/recipe-record";
import type { CollectionDisplayState, RecipeDisplayState } from "#/lib/recipes/visibility";
import type { RecipeTagLabel } from "#/lib/recipe-tags";

// --- provenance ---------------------------------------------------------

/** The three provenance glyphs the design maps: web / handwritten-note / atproto handle. */
export type SourceKind = "web" | "note" | "handle";

/** A recipe's display provenance: an icon-keyed kind, a label, and an optional link. */
export interface RecipeSource {
  kind: SourceKind;
  label: string;
  url: string | null;
}

// --- the household recipe box -------------------------------------------

/** One ledger row (left pane). Filter/sort/search happen client-side over these. */
export interface HouseholdRecipeRow extends RecipeDisplayState {
  recipeId: string;
  title: string;
  favorite: boolean;
  /** All three are null together when nothing resolved a provenance (`deriveSource`). */
  sourceKind: RecipeSource["kind"] | null;
  sourceLabel: string | null;
  sourceUrl: string | null;
  /** Total time in whole minutes, or null (sorts last under "Quickest"). */
  totalMinutes: number | null;
  /** Pre-formatted display string for `totalMinutes` ("1h 30m"), or null. */
  totalTimeDisplay: string | null;
  keywords: string[];
  thumbUrl: string | null;
  /** ISO timestamp the recipe was added to the box (`household_recipe.added_at`). */
  addedAt: string;
  /** "@handle" of whoever added it, already prefixed; null when unresolvable. */
  addedByHandle: string | null;
  /** Source went unavailable on the network; still renders from cache. */
  unavailable: boolean;
}

/** Per-serving nutrition; individual cells are null when the value is absent. */
export interface RecipeNutrition {
  calories: number | null;
  protein: number | null;
  carbs: number | null;
  fat: number | null;
}

/** The shared private note on a boxed recipe. */
export interface HouseholdRecipeNoteView {
  body: string;
  updatedAt: string;
}

/** Full detail for a boxed recipe (right pane). */
export interface HouseholdRecipeDetail extends RecipeDisplayState {
  recipeId: string;
  title: string;
  description: string | null;
  /** Null when nothing resolved a provenance — the pane omits the line. */
  source: RecipeSource | null;
  images: Array<{ url: string; alt: string | null }>;
  ingredients: string[];
  instructions: string[];
  keywords: string[];
  recipeYield: string | null;
  /** Parsed leading integer of `recipeYield`, or null. */
  serves: number | null;
  totalMinutes: number | null;
  totalTimeDisplay: string | null;
  cuisine: string | null;
  category: string | null;
  nutrition: RecipeNutrition;
  favorite: boolean;
  note: HouseholdRecipeNoteView | null;
  /** Best-effort handle of whoever added it to the box ("saved by @handle"). */
  addedByHandle: string | null;
  unavailable: boolean;
  /** ISO timestamp the source went unavailable, when known. */
  unavailableSince: string | null;
  /**
   * Whether (and when next) this recipe is on the household's meal plan, so the
   * remove-from-box flow can warn without a second round trip (plan §7.2 / D8).
   * Nullable so a caller must guard: the field is absent-shaped for any payload
   * built before the planner shipped.
   */
  plannedUsage: PlannedUsage | null;
  /**
   * Set when this recipe is pinned in the box by autoimport: its publisher is a
   * live member of this household with Autoimport My Recipes on, so removing it
   * is refused server-side (`autoimport_protected`) — it would reappear on the
   * next sweep anyway. `null` when nothing pins it.
   *
   * `handle` is the publisher's "@handle" (null when we know their DID but no
   * handle), and `isSelf` marks the "this one is yours" wording.
   *
   * Optional for the same reason `plannedUsage` is nullable: a payload built
   * before this shipped and still sitting in IndexedDB has no such key.
   */
  autoimportLock?: { handle: string | null; isSelf: boolean } | null;
  /**
   * A draft whose household has a space to put it in. Optional like
   * `autoimportLock`: an older cached payload has no such key.
   */
  canSaveToHousehold?: boolean;
  /**
   * Diets the AUTHOR declared on the recipe itself (`recipe.suitable_for_diet`),
   * prettified. Distinct from anything the enrichment pipeline derived — see
   * `enrichment` below, and `lib/recipe-tags.ts` for how the two merge.
   *
   * Optional for the same reason `plannedUsage` is nullable: a payload built
   * before this shipped and still sitting in IndexedDB has no such key.
   */
  suitableForDiet?: string[];
  /**
   * Enrichment labels for the tag strip, riding along on the detail payload so
   * they land in the offline cache with everything else rather than needing a
   * second request the browser cannot make offline.
   *
   * Three states, all meaningful: an array (enriched), `null` (never enriched
   * — no pipeline row exists at all), and ABSENT (a pre-feature payload out of
   * a stale IndexedDB cache). The last is why this is optional; enrichment
   * appears on the next refetch, and nothing new has to be invalidated.
   */
  enrichment?: RecipeTagLabel[] | null;
  /**
   * False for a public recipe this household does not keep: the pane renders
   * it read-only, framed as "not in your box yet", with saving it as the one
   * action. The household-private fields above (`favorite`, `note`,
   * `addedByHandle`, `plannedUsage`, `autoimportLock`) are then empty, never
   * another household's.
   *
   * Optional, and ABSENT reads as boxed: a payload sitting in IndexedDB from
   * before this shipped was necessarily a boxed recipe, because the detail
   * read returned nothing at all for any other — so test `inBox !== false`.
   */
  inBox?: boolean;
}

/** One picker result (global public search, excludes already-boxed). */
export interface GlobalRecipeResult {
  recipeId: string;
  title: string;
  description: string | null;
  /** Null when nothing resolved a provenance — the surface omits the line. */
  source: RecipeSource | null;
  thumbUrl: string | null;
  /** "@handle" of the publishing repo, already prefixed; null when unresolvable. */
  handle: string | null;
  /** The publisher's profile link, or null when the handle never resolved. */
  handleUrl: string | null;
}

// --- collections --------------------------------------------------------

/**
 * One collection, with its ordered membership inline (collections plan §5).
 *
 * `listCollections` is the **single** collections read: the chips on a recipe,
 * the counts beside each row, the picker's checkbox state and the scoped ledger
 * all derive from this array joined client-side against the already-cached
 * `householdRecipesQuery`. Membership therefore travels as bare `recipeIds`
 * rather than as embedded rows — the rows are already in the cache, and
 * duplicating them here would give one recipe two cache entries that could
 * disagree about its title.
 *
 * `recipeIds` is in `recipe_collection_entry.position` order, which is also the
 * order the published record's `recipes` array carries (§2.10). `position` is
 * the collection's own place in the household-wide list, and is local-only —
 * it is never published.
 *
 * The publish fields are all-or-none, mirroring the DB's shape CHECK: either
 * every one of them is set or every one is null. `publishedByHandle` is
 * resolved server-side (`resolveAdderHandles`) so the UI can say "Published by
 * @sam" without a second lookup, and can still be null for a DID nothing in
 * this instance has ever seen.
 */
export interface CollectionSummary extends CollectionDisplayState {
  id: string;
  name: string;
  description: string | null;
  /** Place in the household-wide list, dense `0..n-1`. Local-only, never published. */
  position: number;
  /** Member recipe ids, in entry-position order — the published array order. */
  recipeIds: string[];
  createdByDid: string;
  /** DID whose PDS holds the record and whose session every re-put goes through. */
  publishedByDid: string | null;
  /** "@handle" for `publishedByDid`, already prefixed; null when unresolvable. */
  publishedByHandle: string | null;
  /** ISO timestamp of the FIRST publish; a re-put never bumps it. */
  publishedAt: string | null;
  /** A re-put failed and the published copy is behind. Annotates; never blocks. */
  recordStale: boolean;
  /** at:// uri of the published record, or null while unpublished. */
  uri: string | null;
}

// --- the meal plan ------------------------------------------------------

export interface PlanRecipeEntry extends RecipeDisplayState {
  id: string;
  kind: "recipe";
  position: number;
  recipeId: string;
  title: string;
  /** Popover hero (4:3). Null ⇒ the design's utensils placeholder. */
  imageUrl: string | null;
  totalMinutes: number | null;
  totalTimeDisplay: string | null;
  /** Null when nothing resolved a provenance — the popover omits the line. */
  source: RecipeSource | null;
  /** Still in the household box? False ⇒ "not in box" flag + "Add back to your box". */
  inBox: boolean;
  /** Source went unavailable on the network; still renders from the local cache. */
  unavailable: boolean;
  cookedAt: string | null;
  /** "@sam", already prefixed; null when unresolvable. */
  cookedByHandle: string | null;
  addedByHandle: string | null;
}

export interface PlanNoteEntry {
  id: string;
  kind: "note";
  position: number;
  body: string;
  /** Notes are never "cooked" — kept so callers can read `.cookedAt` uniformly. */
  cookedAt: null;
  addedByHandle: string | null;
}

export type PlanEntry = PlanRecipeEntry | PlanNoteEntry;

export interface PlanDay {
  date: PlanDate;
  isToday: boolean;
  /** The design dims past days. Dimming is not disabling — they stay editable (D6). */
  isPast: boolean;
  /** Always all 4 keys, possibly empty arrays. */
  slots: Record<MealSlot, PlanEntry[]>;
}

export interface PlanWeek {
  weekStart: PlanDate;
  weekEnd: PlanDate;
  timezone: string;
  weekStartDay: number;
  today: PlanDate;
  /** Exactly 7. */
  days: PlanDay[];
  /** Panel stats + the shopping button's "Add all N to shopping list" label. */
  recipeEntryCount: number;
  /** Slots (of 28) with no live entry — the panel's "N of 28 slots still empty". */
  emptySlotCount: number;
  cookedCount: number;
}

/** Powers the remove-from-box warning (§7.2). */
export interface PlannedUsage {
  total: number;
  upcoming: number;
  nextDate: PlanDate | null;
}

/** What a write returns about a row it created. */
export interface CreatedPlanEntry {
  id: string;
  kind: "recipe" | "note";
  position: number;
  recipeId: string | null;
}

/** What a copy did, in the server's own (re-snapped) terms. */
export interface CopiedWeek {
  copied: number;
  fromWeek: PlanDate;
  toWeek: PlanDate;
  /** The destination week's last date — the toast's "… to Aug 10 – Aug 16". */
  toWeekEnd: PlanDate;
}

// --- the grocery list ---------------------------------------------------

/** A row as the list renders it. */
export interface GroceryItemRow {
  id: string;
  foodSlug: string | null;
  displayName: string;
  aisle: Aisle;
  /** Rendered total: `1 lb 8 oz`, `2½ cups`, `3 cloves`. `null` when unknown. */
  quantityDisplay: string | null;
  /** Raw base-unit total, so the client can re-render after an inline edit. */
  quantity: number | null;
  unit: string | null;
  unitDim: string | null;
  isManual: boolean;
  checkedAt: string | null;
  checkedByHandle: string | null;
  /** The recipes that put this on the list, resolved to titles. */
  sources: GroceryItemSourceRow[];
}

export interface GroceryItemSourceRow {
  recipeId: string | null;
  title: string | null;
  /** The ingredient line, verbatim, as it read when it was added. */
  rawText: string;
  scale: number;
}

export interface GroceryListPayload {
  items: GroceryItemRow[];
  /** Server time at read, so the client can apply the TTL without clock skew. */
  readAt: string;
  /** How long a checked row stays visible, in seconds (plan D10). */
  checkedTtlSeconds: number;
}

/** A candidate row in the confirm-preview dialog (plan D9). Nothing written. */
export interface GroceryPreviewRow {
  /** Stable within one preview; the client sends back the ones it wants. */
  key: string;
  foodSlug: string | null;
  nameNorm: string;
  displayName: string;
  aisle: Aisle;
  quantity: number | null;
  quantityMax: number | null;
  quantityDisplay: string | null;
  unit: string | null;
  /**
   * Not `string`: a preview row is handed straight back to `commitGroceryAdd`,
   * whose validator only accepts the three real dimensions. Widening this to
   * `string` makes that round trip fail to typecheck, which is exactly what
   * `grocery.db.test.ts` caught.
   */
  unitDim: UnitDim;
  mergeUnit: string | null;
  /** Shown but unchecked by default (plan D9). */
  isStaple: boolean;
  /** True when this food already has a live row that this would merge into. */
  mergesInto: string | null;
  sources: Array<{ recipeId: string | null; planEntryId: string | null; rawText: string; scale: number; quantityBase: number | null }>;
}

/**
 * What `previewGroceryAdd` is asked for: some recipes (optionally scaled), a
 * plan week, or both. A **request** contract rather than a response one — §7's
 * migration path for these is a shared Zod schema used by the server validator
 * and the port alike; M1 gets as far as one shared TypeScript shape, which is
 * what stops the client from guessing the field names.
 */
export interface GroceryPreviewInput {
  recipes?: Array<{ recipeId: string; scale?: number }>;
  /** A week start; the server snaps it to the household's week-start day. */
  planWeek?: PlanDate;
}

/** One row handed back to `commitGroceryAdd` — a `GroceryPreviewRow` minus the
 * fields the dialog owns (`key`, `isStaple`, `mergesInto`), with the quantity
 * as edited. */
export interface GroceryCommitRow {
  foodSlug: string | null;
  nameNorm: string;
  displayName: string;
  aisle: Aisle;
  quantity: number | null;
  quantityMax: number | null;
  unit: string | null;
  unitDim: UnitDim | null;
  mergeUnit: string | null;
  sources: Array<{ recipeId: string | null; planEntryId?: string | null; rawText: string; scale?: number; quantityBase: number | null }>;
}

/** An absolute patch of one list row. Absolute by construction, which is what
 * lets it queue offline unchanged in M2 (§5.2). */
export interface GroceryItemPatch {
  itemId: string;
  displayName?: string;
  quantity?: number | null;
  unit?: string | null;
}

export interface GroceryPreview {
  rows: GroceryPreviewRow[];
  /** Recipes the preview drew from, for the dialog's header copy. */
  recipes: Array<{ recipeId: string; title: string; scale: number }>;
}

// --- households, members, invites ---------------------------------------

/** The two membership ranks. Ordered: an owner can do everything a member can. */
export type Role = "owner" | "member";

/** A caller's membership in one household, for list/summary UIs. */
export interface HouseholdSummary {
  id: string;
  name: string;
  role: Role;
  memberCount: number;
}

/** One live member for the household-management members list. */
export interface HouseholdMemberView {
  did: string;
  role: Role;
  /** ISO timestamp. */
  joinedAt: string;
  /** Denormalized handle from `atproto_repo` (best-effort, may be null). */
  handle: string | null;
  invitedByDid: string | null;
  /** True when this row is the caller (so the UI can label "you"). */
  isSelf: boolean;
  /** Whether this member's public recipes are autoimported into the household. */
  autoimportMyRecipes: boolean;
}

/**
 * The result of a change to a household that has an account on the group host.
 * Three refusals are results rather than errors, because each has its own remedy:
 * - `reauth_required` — the CALLER's atproto grant is too old. They reconnect.
 * - `needs_reauth` — the HOUSEHOLD's account must be reconnected by an owner.
 * - `handle_taken` — the handle picked for a new account is not free. They pick another.
 */
export type HouseholdActionResult<T extends object = object> =
  | ({ status: "ok" } & T)
  | { status: "reauth_required"; missingScope: string | null }
  | { status: "needs_reauth" }
  | { status: "handle_taken" };

/** Whether a household's account could be called `label` + `domain`. */
export interface HandleCheck {
  /** What was checked. When a free one was asked for, it may differ from what was sent. */
  label: string;
  /** The group host's suffix, with its leading dot. */
  domain: string;
  available: boolean;
}

/** What converting an old household to a group did. */
export interface ConvertedHousehold {
  /** The handle its account has. */
  handle: string;
  /** Members who join the group once they have signed in to Buttery again. */
  waiting: string[];
  /** Members who could not be joined just now. They can join from the household's settings. */
  failed: string[];
}

/**
 * How far a change to the recipe box or a collection has got. In every case it is saved in Buttery.
 * - `none` — the household has no account, so there is nowhere further to go.
 * - `synced` — it is in the household space.
 * - `pending` — it is owed to the space, and a later request will make the write.
 * - `needs_reauth` — as `pending`, but an owner has to reconnect the account first.
 */
export type HouseholdSync = "none" | "synced" | "pending" | "needs_reauth";

/**
 * What an edit to a collection reports beyond being saved. A collection can have
 * two records, and either can be behind without the other.
 */
export interface CollectionSync {
  /** The public copy, if it has one, could not be updated. `retryCollectionSync` tries again. */
  stale: boolean;
  /** The household's own record. `none` also when the edit changed nothing. */
  household: HouseholdSync;
}

/** What the edit form starts from. */
export interface RecipeForEdit {
  recipeId: string;
  record: RecipeRecordInput;
  /** Set for an imported recipe, whose attribution stays the page it came from. */
  sourceUrl: string | null;
  imageUrl: string | null;
}

/** Recipes and collections Buttery has and the household space doesn't yet. */
export interface UnsyncedCount {
  recipes: number;
  collections: number;
}

/** What converting would do, from Buttery's own records. */
export interface ConversionPreview extends UnsyncedCount {
  /** Members who join the account as it is made, by handle. Never the owner converting. */
  joining: string[];
  /** Members who have to sign in to Buttery again before they can join. */
  waiting: string[];
}

/**
 * Where the person looking stands with the account.
 * - `in` — they are in the household's group.
 * - `can_join` — they are not, and can join now.
 * - `needs_sign_in` — they are not, and have to sign in to Buttery again to join.
 * - null — unknown, because the account is disconnected or the group host can't be asked.
 */
export type AccountStanding = "in" | "can_join" | "needs_sign_in" | null;

/** A household's account on the group host. `none` = created before accounts existed, and not converted since. */
export type HouseholdAccountView =
  | {
      state: "none";
      /** An earlier conversion made an account with this handle and got no further. Converting finishes it. */
      unfinishedHandle: string | null;
      preview: ConversionPreview;
    }
  | {
      state: "active" | "needs_reauth";
      did: string;
      /** Null when the group host can't be asked right now. */
      handle: string | null;
      /** Handle of the owner Buttery was connected by, when known. */
      connectedByHandle: string | null;
      you: AccountStanding;
      unsynced: UnsyncedCount;
    };

/** Whether the app chrome should ask the caller to convert their household: true only for an owner of a household with no account. */
export interface ConversionNudge {
  convert: boolean;
}

/** A pending BOUND invite for the caller, surfaced on the onboarding screen. */
export interface PendingInvite {
  /**
   * Bound-invite rows are surfaced by their `id` because the raw token is
   * unrecoverable (only `token_hash` is stored). Accept/decline therefore go
   * through `acceptBoundInviteById` / `declineBoundInviteById`, NOT the
   * token-based `acceptInvite`/`declineBoundInvite` (which need the raw token
   * from a shareable link).
   */
  inviteId: string;
  householdName: string;
  inviterHandle: string | null;
  role: Role;
  /** ISO timestamp the invite was created — the chooser dates it ("· 2 days ago"). */
  createdAt: string;
}

/**
 * The §5 state-machine verdict for the current caller.
 * - `active` — a live active household is confirmed (or was just auto-set for a
 *   single-membership user); render the app in it.
 * - `pick`  — 2+ live memberships; show the picker.
 * - `onboard` — 0 live memberships; show the single onboarding screen carrying
 *   the caller's pending bound invites (empty array → empty state).
 */
export type OnboardingVerdict =
  | { kind: "active"; householdId: string; name: string }
  | { kind: "pick"; households: HouseholdSummary[] }
  | { kind: "onboard"; pendingInvites: PendingInvite[] };

/** One pending invite, safe to expose to owners. Never includes `token_hash`. */
export interface InviteSummary {
  id: string;
  role: Role;
  /** DID this invite is locked to (bound invite), or null for an open link. */
  boundToDid: string | null;
  maxUses: number;
  uses: number;
  /** ISO timestamp, or null for a never-expiring invite. */
  expiresAt: string | null;
  createdAt: string;
  status: string;
}

/** Public-ish acceptance-screen preview — no use consumed, no auth required. */
export interface InvitePreview {
  householdName: string;
  inviterHandle: string | null;
  role: Role;
}

export interface HouseholdPreferences {
  /** ISO-8601 weekday numbering: 1 = Monday … 7 = Sunday. */
  weekStartDay: number;
  /** IANA zone name, e.g. "America/Chicago". */
  timezone: string;
}

// --- the public (non-household) recipe surface --------------------------

export interface RecipeCardData {
  id: string;
  name: string;
  description: string | null;
  /** ISO timestamp we consider the recipe "published", or null. */
  publishedAt: string | null;
  imageUrl: string | null;
  imageAlt: string | null;
  /** Who published it — the atproto handle, else a short DID, else null. */
  publishedBy: string | null;
  /** Link to the publisher's profile (Bluesky appview), or null. */
  publisherUrl: string | null;
  /**
   * Where the recipe came from — the site, cookbook or person it is credited
   * to, ready for `SourceLink`. Derived from the record's attribution only:
   * the publishing account is a separate segment of every byline that renders
   * this (`publishedBy` + `publisherUrl`), so it is not a fallback here.
   */
  source: RecipeSource | null;
}

/** A recipe's credit line, as stored on `recipe_attribution`. */
export interface RecipeAttributionView {
  kind: string;
  displayName: string | null;
  author: string | null;
  publisher: string | null;
  url: string | null;
}

export interface RecipeDetailData extends RecipeCardData {
  /**
   * Enrichment labels for the tag strip. NOT optional here, unlike
   * `HouseholdRecipeDetail`'s: this payload comes from a route loader on every
   * render and is never cached in IndexedDB, so there is no pre-feature shape
   * to guard against.
   */
  enrichment: RecipeTagLabel[] | null;
  uri: string | null;
  did: string | null;
  images: Array<{ url: string; alt: string | null; aspectW: number | null; aspectH: number | null }>;
  ingredients: string[];
  instructions: string[];
  keywords: string[];
  recipeYield: string | null;
  prepTime: string | null;
  cookTime: string | null;
  totalTime: string | null;
  cuisine: string | null;
  category: string | null;
  cookingMethod: string | null;
  suitableForDiet: string[];
  calories: number | null;
  /**
   * The raw credit row. `source` above is the same thing shaped for display;
   * this keeps the fields the footer's microdata and the JSON-LD author need
   * (`kind` picks Person vs Organization, `author` renders beside a publication
   * name).
   */
  attribution: RecipeAttributionView | null;
}

// --- recipe authoring (online-only, §1.1, but still a wire contract) ------

/**
 * How the author classified a recipe's provenance. A request DTO: it rides
 * inside `SaveRecipeInput` and the import review screen builds one too, so both
 * sides need to name it without importing the writer.
 */
export type AttributionChoice =
  /** Cookbook or magazine. Both fields are lexicon-required; the UI collects the author and prefills nothing. */
  | { kind: "publication"; title: string; author: string }
  /** A person the recipe came from — family, a friend. */
  | { kind: "person"; name: string }
  /** A site the user supplied a URL for by hand (e.g. a bare "Tiktok" source string). */
  | { kind: "website"; name: string; url: string };

/**
 * The first-run nudges the pantry may show. Derived per request rather than
 * stored as flags: `inviteNudge` is "one live member, nobody has dismissed it",
 * so a household that grows past one member stops showing it with no cleanup.
 */
export interface HouseholdNudges {
  inviteNudge: boolean;
}

// --- the randomizer (meal randomizer plan §4) ----------------------------

/**
 * What `getRandomizerPool` is asked for — a **request** contract, like
 * `GroceryPreviewInput` above. All optional and AND-combined (plan §4.1); the
 * server re-clamps every field (`normalizeFilters` in `server/randomizer.ts`)
 * regardless of what a caller sends, so this type only documents the SHAPE,
 * never the trusted bound.
 */
export interface RandomizerFilters {
  /** Draw from the household box, or (opt-in) the wider public corpus. Default `"box"`. */
  source?: "box" | "corpus";
  /**
   * Draw from these collections only (box source only — a no-op for
   * `"corpus"`). ORed: a recipe qualifies if it sits in ANY of them, which is
   * what a checkbox list means when two boxes are ticked. Empty or absent is
   * no collection filter at all, not "no collections".
   */
  collectionIds?: string[];
  favoritesOnly?: boolean;
  /** §2.1: matches `recipe.recipe_cuisine` OR an enrichment `cuisine` label — same `recipe_vocab` dimension either way. */
  cuisine?: string;
  /** Minutes; filters `total_time_seconds <= n * 60`. */
  maxCookMinutes?: number;
  /**
   * Keep recipes with no `total_time_seconds` eligible even while
   * `maxCookMinutes` is set. **Default `true`.**
   *
   * The plan (§2.3) specified `false`, on the reasoning that a max-time filter
   * should mean what it says. Measured coverage overturned it: only 49% of a
   * seeded box carries `total_time_seconds`, so defaulting off meant touching
   * the time chip silently halved the shelf — the exact failure §2.3 named,
   * arrived at from the other direction. Defaulting on makes the destructive
   * act the deliberate one.
   */
  includeUntimed?: boolean;
  /** Case-insensitive ingredient-text substring. */
  ingredient?: string;
  mealType?: string;
  /** Every listed slug must be `likely` (AND). */
  diets?: string[];
  /** A recipe is excluded if ANY listed slug is `contains`/`may_contain` — an exclusion, never a positive "safe for" claim (§4.2). */
  avoidAllergens?: string[];
  spiceLevel?: string;
  /** Hide recipes planned in the last N days. `undefined` ⇒ the default (14); `null` ⇒ off. */
  skipRecentDays?: number | null;
}

/** One lightweight drawn-recipe card — the same fields `HouseholdRecipeRow` carries, so the card renders before the full detail query lands (§4.4). */
export interface RandomizerCard {
  recipeId: string;
  title: string;
  /** All three are null together when nothing resolved a provenance (`deriveSource`). */
  sourceKind: RecipeSource["kind"] | null;
  sourceLabel: string | null;
  sourceUrl: string | null;
  totalMinutes: number | null;
  totalTimeDisplay: string | null;
  thumbUrl: string | null;
  /** Always `false` for a `source: "corpus"` card — no `household_recipe` row exists to favorite until it's kept (§4.5). */
  favorite: boolean;
}

/** One facet option — a slug the pool actually contains, with its display label. */
export interface RandomizerFacetOption {
  slug: string;
  label: string;
}

/**
 * The filter menus' options, scoped to slugs PRESENT IN THE CURRENT SCOPE
 * (plan §6.3: "never the full vocabulary") — computed over the same scope as
 * `totalInScope`/`unenrichedInScope`/`skippedRecent` below, so options never
 * vanish as other filters narrow the pool.
 *
 * `diets` excludes `gluten_free` and `dairy_free` — those two live under the
 * `avoidAllergens` control instead (§6.3), so a household never has two
 * differently-spelled controls for the same intent. `mealTypes` and
 * `spiceLevels` are ORDERED sets (breakfast→…→drink; mild→medium→hot), not
 * alphabetical lists; `cuisines`/`diets`/`allergens` are sorted by label.
 */
export interface RandomizerFacets {
  cuisines: RandomizerFacetOption[];
  mealTypes: RandomizerFacetOption[];
  diets: RandomizerFacetOption[];
  allergens: RandomizerFacetOption[];
  spiceLevels: RandomizerFacetOption[];
}

/**
 * `getRandomizerPool`'s response (plan §4.3, §4.5). `totalInScope`,
 * `unenrichedInScope`, `skippedRecent` and `facets` are ALL computed over the
 * same "scope" — source (+ collection), before every other filter — so they
 * describe one consistent baseline rather than four different slices.
 */
export interface RandomizerPool {
  source: "box" | "corpus";
  pool: RandomizerCard[];
  /** Scope size (box, or the collection) before ANY filter. */
  totalInScope: number;
  /** Of the scope, how many carry no `recipe_enrichment` row, or a row with `status !== "ok"` — the §4.3 coverage line's input. */
  unenrichedInScope: number;
  /** Of the scope, how many the recency filter currently hides — drives "· skipping 6 from the last 2 weeks". `0` when `skipRecentDays` is off. */
  skippedRecent: number;
  /** `true` when a `source: "corpus"` draw hit the cap and was truncated. Always `false` for `"box"`. */
  capped: boolean;
  /** The cap constant applied when `capped` is (or would be) hit — currently 200. */
  cap: number;
  facets: RandomizerFacets;
}
