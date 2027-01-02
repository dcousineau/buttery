import { createServerFn, createServerOnlyFn } from "@tanstack/react-start";
import dayjs from "dayjs";
import duration from "dayjs/plugin/duration.js";
import type { Main as RecipeRecord } from "@buttery/lexicons/exchange/recipe/recipe";
import { validateRecipeRecord } from "#/lib/recipe-record";
import type { FieldIssue, RecipeRecordInput } from "#/lib/recipe-record";
import { labelForSlug, slugForToken } from "#/lib/recipe-vocab";

dayjs.extend(duration);

// Local recipe authoring: save a recipe to the household, edit it there, and
// publish it to the author's atproto PDS. The wire contract is the exchange.recipe.recipe
// record shape (minus the server-stamped $type/timestamps) wrapped in a thin
// Buttery envelope. See docs/plans/2026-08-02-create-recipes.md §A2.
//
// Server-only deps (db, blob storage, atproto client) are pulled in via dynamic
// import() inside the handlers so this module stays out of the client bundle.
// This applies to the exported helpers too: `persistRecipeDraft` takes `db` as a
// parameter and reaches everything else (`ulid`, `recipe-meta`, the normalizers)
// through dynamic import, so importing it costs a client bundle nothing.
//
// `persistRecipeDraft` is the shared persistence core: `saveRecipe` and the batch
// import commit path both go through it, so a recipe is written exactly one way
// (docs/plans/2026-08-09-paprika-import.md §2.4, §7.3). It validates, inserts and
// writes the dedupe keys; it never checks for duplicates and never publishes.

// The record shape and the lexicon gate live in `#/lib/recipe-record` so the import review
// screen can predict this module's verdict with the *same* schema instead of a second copy
// of the length caps. Re-exported here because this module is still their public address.
export type { FieldIssue, RecipeRecordInput };
import type { AttributionChoice, HouseholdSync, RecipeForEdit } from "#/lib/api/types";
import type { RecipeContent } from "./recipe-content";

/**
 * A recipe's hero, as a save can refer to it — and there is only one way.
 *
 * The bytes are already in Buttery's bucket by the time a save mentions them:
 * the browser asked for a presigned URL and PUT them straight there
 * (`#/lib/recipe-image-upload`). All that crosses the wire here is the id of
 * that upload, which the server redeems against the *session's* own account.
 *
 * This used to be a three-armed union — a staged id, inline base64, or a
 * third-party URL for the server to go fetch itself. The last of those was the
 * losing fetcher: hotlink protection refuses a datacenter IP far more often than
 * it refuses a browser. Now there is one door. An image the browser could not
 * read is a recipe with no photo, never a recipe that borrows one.
 */
export interface RecipeImageInput {
  uploadId: string;
  alt?: string;
  /**
   * Where these bytes came from, when they came from somewhere — an imported
   * hero the browser fetched cross-origin, rather than a file the user picked.
   *
   * Recorded, never used. It is not an alternative to the upload and cannot
   * become one: `recipe_pending_image.object_key` is `not null`, so a row always
   * has our bytes behind it and no read path has a URL to fall back to. That is
   * the difference between this and the `source_url` column as it was, which was
   * a *substitute* for bytes and got rendered as an `<img src>` on our own page.
   */
  sourceUrl?: string | null;
}

export interface SaveRecipeInput {
  record: RecipeRecordInput;
  publish: boolean;
  /** Set for imported recipes; locks Website attribution + drives dedupe. */
  sourceUrl?: string | null;
  image?: RecipeImageInput | null;
}

/**
 * Wherever there is a `recipeId`, the recipe is saved in Buttery and boxed, and
 * `household` says how far its record in the household space has got.
 */
export type SaveRecipeResult =
  | { status: "ok"; recipeId: string; published: boolean; household: HouseholdSync }
  | { status: "invalid"; issues: FieldIssue[] }
  | { status: "duplicate"; existingRecipeId: string }
  // Publishing is turned off by the atproto-publishing kill switch. The recipe is
  // still saved; `recipeId` points at it so the caller can land on it.
  | { status: "publish_disabled"; recipeId: string; household: HouseholdSync }
  // The signed-in account's atproto grant predates the scopes publishing needs
  // (see PERSONAL_SCOPE). The recipe is saved; the caller must send the user back
  // through authorization before the PDS write can succeed.
  | { status: "reauth_required"; recipeId: string; missingScope: string | null; household: HouseholdSync };

export interface UpdateRecipeInput {
  recipeId: string;
  record: RecipeRecordInput;
  /** A new photo, null to remove the one it has, or absent to leave it alone. */
  image?: RecipeImageInput | null;
}

export type UpdateRecipeResult = { status: "ok"; household: HouseholdSync } | { status: "invalid"; issues: FieldIssue[] };

// --- attribution enforcement --------------------------------------------

const ATTR_TYPE_PREFIX = "exchange.recipe.defs#attribution";

/** Bare hostname of a URL ("https://www.smittenkitchen.com/…" → "smittenkitchen.com"). */
function domainOf(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

/**
 * What a human said a URL-less recipe came from, before it is a lexicon
 * attribution. The three shapes are the three answerable choices from the
 * import review screen's bulk classification step (§8.1) — "skip these" is the
 * fourth choice there and never reaches the server.
 *
 * This exists so the one place that turns free text into an attribution is
 * `resolveAttribution`, shared by the create form and the import commit path.
 * Duplicating it in the importer is how the two drift: §8.2 forbids inventing
 * an author from a title or a name from a page reference, and that rule is only
 * enforceable if there is a single implementation of it.
 */
export type { AttributionChoice };

/** Build a lexicon attribution from a user's classification, or null if the choice is incomplete. */
function attributionFromChoice(choice: AttributionChoice): RecipeRecord["attribution"] | null {
  const trim = (v: string | undefined): string => (typeof v === "string" ? v.trim() : "");
  switch (choice.kind) {
    case "publication": {
      const title = trim(choice.title);
      const author = trim(choice.author);
      // Both are lexicon-required. Never fabricate one from the other (§8.2).
      if (!title || !author) return null;
      return { $type: "exchange.recipe.defs#attributionPublication", title, author };
    }
    case "person": {
      const name = trim(choice.name);
      if (!name) return null;
      return { $type: "exchange.recipe.defs#attributionPerson", name };
    }
    case "website": {
      const url = trim(choice.url);
      const name = trim(choice.name) || domainOf(url) || url;
      if (!url || !name) return null;
      return { $type: "exchange.recipe.defs#attributionWebsite", name, url } as RecipeRecord["attribution"];
    }
  }
}

/**
 * Enforce Buttery's non-negotiable attribution rule (the lexicon marks it
 * optional; we don't). For imported recipes, re-derive a Website attribution
 * server-side from the source URL — the client's attribution is never trusted
 * when `sourceUrl` is present. Failing that, a caller may hand in an explicit
 * free-text classification (§8.1); failing that, the record must already carry
 * a lexicon attribution. Returns the attribution object, or null if the caller
 * must be rejected.
 */
export function resolveAttribution(record: RecipeRecordInput, sourceUrl: string | null, choice?: AttributionChoice | null): RecipeRecord["attribution"] | null {
  if (sourceUrl) {
    const name = domainOf(sourceUrl);
    return {
      $type: "exchange.recipe.defs#attributionWebsite",
      url: sourceUrl,
      name: name ?? sourceUrl,
    } as RecipeRecord["attribution"];
  }
  if (choice) return attributionFromChoice(choice);
  const attr = record.attribution as { $type?: string } | undefined;
  if (!attr || typeof attr.$type !== "string" || !attr.$type.startsWith(ATTR_TYPE_PREFIX)) {
    return null;
  }
  return record.attribution;
}

// --- normalization (mirror services/pipeline/src/workflows/atproto-sync/render.ts) ---

function durationSeconds(v: string | null | undefined): number | null {
  if (!v || v[0] !== "P") return null;
  const secs = dayjs.duration(v).asSeconds();
  return Number.isFinite(secs) && secs > 0 ? Math.round(secs) : null;
}

function attributionKind(type: string | undefined): string {
  const frag = type?.split("#attribution")[1];
  return frag ? frag[0].toLowerCase() + frag.slice(1) : "unknown";
}

interface FlatAttribution {
  kind: string;
  displayName: string | null;
  author: string | null;
  publisher: string | null;
  url: string | null;
  license: string | null;
  raw: Record<string, unknown>;
}

function flattenAttribution(attr: RecipeRecord["attribution"]): FlatAttribution | null {
  const a = attr as Record<string, unknown> | undefined;
  if (!a || typeof a !== "object") return null;
  const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
  return {
    kind: attributionKind(str(a.$type) ?? undefined),
    displayName: str(a.name) ?? str(a.title),
    author: str(a.author),
    publisher: str(a.publisher),
    url: str(a.url),
    license: str(a.license),
    raw: a,
  };
}

// --- server functions ----------------------------------------------------

export const saveRecipe = createServerFn({ method: "POST" })
  .validator((data: SaveRecipeInput) => data)
  .handler(async ({ data }): Promise<SaveRecipeResult> => {
    const { getDb } = await import("#/lib/db");
    const { assertMember } = await import("./authz");
    const { activeContext } = await import("./recipe-context");
    const { did, householdId } = await activeContext();
    await assertMember(did, householdId);

    return await runSave(getDb(), { did, householdId }, data);
  });

/**
 * Sign a form the browser POSTs one recipe photo at, keyed from the session's DID.
 * The bucket enforces the policy (key, type, 2 MB cap); the checks here only save
 * a round trip. Writes nothing: an unsaved upload ages out under `uploads/`.
 */
export const createRecipeImageUpload = createServerFn({ method: "POST" })
  .validator((data: { mime: string; size: number }) => ({ mime: String(data?.mime ?? ""), size: Number(data?.size ?? 0) }))
  .handler(async ({ data }): Promise<{ uploadId: string; url: string; fields: Record<string, string>; previewUrl: string } | null> => {
    const { activeContext } = await import("./recipe-context");
    const { assertMember } = await import("./authz");
    const { isAllowedImageMime, MAX_IMAGE_BYTES } = await import("#/lib/recipe-image");
    const { isBlobStorageConfigured, presignDownload, presignUpload, uploadKey } = await import("#/lib/blob-storage");
    const { ulid } = await import("./household/ids");

    // A signed URL is a write credential for shared infrastructure, so it is
    // gated like every other write here even though it touches no household
    // data: the key is derived from the DID alone.
    const { did, householdId } = await activeContext();
    await assertMember(did, householdId);

    if (!isBlobStorageConfigured()) return null;
    if (!isAllowedImageMime(data.mime)) return null;
    if (!Number.isInteger(data.size) || data.size <= 0 || data.size > MAX_IMAGE_BYTES) return null;

    const uploadId = ulid();
    const key = uploadKey(did, uploadId);
    // Signed before the object exists; it resolves once the POST lands, which is
    // how the form previews the bucket's copy rather than the local file.
    const [upload, previewUrl] = await Promise.all([presignUpload(key, data.mime), presignDownload(key)]);
    return { uploadId, ...upload, previewUrl };
  });

/**
 * Copy a remote image into Buttery's bucket from the server, and hand back an
 * upload id a save can redeem — the fallback for a host the browser cannot read.
 *
 * The browser tries first (`#/lib/recipe-image-upload`) and usually wins: a tab
 * carries the user's own IP and referer, which is exactly what hotlink
 * protection is looking for, and a datacenter IP is exactly what it refuses.
 * What a tab cannot do is read a response that carries no
 * `Access-Control-Allow-Origin` — some CDNs (`assets.bonappetit.com` among them)
 * send none, and to a browser that image simply does not exist. The two fetchers
 * fail on disjoint sets of hosts, which is the whole reason there are two.
 *
 * This signs a form with `presignUpload` and POSTs it like any other client
 * rather than writing to S3 with the bucket credentials directly. The presigned
 * POST's policy is what enforces the key, the content type and the 2 MB cap, so
 * routing through it keeps enforcement at the bucket and adds no second write
 * door to `#/lib/blob-storage`.
 *
 * These bytes crossing this server is the second deliberate exception to that
 * module's "bytes never pass through this server" invariant, and it is the same
 * exception as publish: a hop the browser cannot make.
 *
 * Every failure is null. A photo is the one part of a recipe allowed to go
 * missing, so this never throws.
 */
export const copyRemoteImage = createServerFn({ method: "POST" })
  .validator((data: { url: string }) => ({ url: String(data?.url ?? "").trim() }))
  .handler(async ({ data }): Promise<{ uploadId: string; previewUrl: string } | null> => {
    const { activeContext } = await import("./recipe-context");
    const { assertMember } = await import("./authz");

    // Gated identically to `createRecipeImageUpload`: a bucket write is a write
    // credential for shared infrastructure even though no household row moves.
    const { did, householdId } = await activeContext();
    await assertMember(did, householdId);

    return await runCopyRemoteImage(did, data.url);
  });

/** Injectable fetch so the DB test needs no network and no public host. */
export interface CopyRemoteImageDeps {
  fetchBytes(url: string, opts: { maxBytes: number }): Promise<{ bytes: Uint8Array; contentType: string | null }>;
}

/** Server-side copies one account may ask for, and the window they are counted in. */
const COPY_IMAGE_LIMIT = 30;
const COPY_IMAGE_WINDOW_SECONDS = 600;

export const runCopyRemoteImage = createServerOnlyFn(
  async (did: string, url: string, deps?: Partial<CopyRemoteImageDeps>): Promise<{ uploadId: string; previewUrl: string } | null> => {
    const { isBlobStorageConfigured, presignDownload, presignUpload, uploadKey } = await import("#/lib/blob-storage");
    if (!isBlobStorageConfigured()) return null;

    // Rate limit on our own egress: INCR the account's counter, stamp the TTL on
    // the first hit of a window, refuse past the limit. If Redis is unreachable
    // this fails OPEN, exactly like the scrape limiter — the limit is abuse
    // mitigation, not a correctness gate, and losing photos because a cache is
    // down would be the worse failure.
    try {
      const { getRedis } = await import("#/lib/redis");
      const redis = getRedis();
      const counterKey = `imgcopy:${did}`;
      const count = await redis.incr(counterKey);
      if (count === 1) await redis.expire(counterKey, COPY_IMAGE_WINDOW_SECONDS);
      if (count > COPY_IMAGE_LIMIT) return null;
    } catch {
      // Redis down → allow the copy.
    }

    const { MAX_IMAGE_BYTES, sniffImageMime } = await import("#/lib/recipe-image");

    // `safeFetchBytes` is the SSRF guard every user-supplied URL goes through. It
    // is the default rather than a hard dependency because that guard rejects
    // loopback, so a test cannot point this at an HTTP server it started itself —
    // the same reasoning as `StageImagesDeps.fetchRemote`, with more teeth.
    const fetchBytes: CopyRemoteImageDeps["fetchBytes"] =
      deps?.fetchBytes ??
      (async (target, opts) => {
        const { safeFetchBytes } = await import("#/lib/net/safe-fetch");
        return await safeFetchBytes(target, opts);
      });

    let bytes: Uint8Array;
    try {
      ({ bytes } = await fetchBytes(url, { maxBytes: MAX_IMAGE_BYTES }));
    } catch {
      // A blocked host, a hotlink refusal, a timeout, an oversize body — every
      // `SafeFetchError` and everything else lands on the same outcome: no photo.
      return null;
    }

    // The remote's declared `content-type` is not consulted; the sniff decides
    // what this is and what we store it as. See `sniffImageMime`.
    const mime = sniffImageMime(bytes);
    if (!mime) return null;

    const { ulid } = await import("./household/ids");
    const uploadId = ulid();
    const key = uploadKey(did, uploadId);
    const ticket = await presignUpload(key, mime);

    const form = new FormData();
    // Policy fields first: S3 reads the FIRST `file` part as the object body, so a
    // field appended after it is never seen.
    for (const [name, value] of Object.entries(ticket.fields)) form.append(name, value);
    // The `new Uint8Array` re-homes the view onto an ArrayBuffer of its own, which
    // is what `BlobPart` accepts and what keeps this correct for a `bytes` that is
    // a subarray of something larger. 2 MB at most, so the copy is free.
    form.append("file", new Blob([new Uint8Array(bytes)], { type: mime }), uploadId);

    try {
      const res = await fetch(ticket.url, { method: "POST", body: form });
      if (!res.ok) return null;
    } catch {
      return null;
    }

    // Signed after the POST landed, so it resolves immediately for the preview.
    return { uploadId, previewUrl: await presignDownload(key) };
  },
);

export const publishRecipe = createServerFn({ method: "POST" })
  .validator((data: { recipeId: string }) => ({ recipeId: String(data?.recipeId ?? "") }))
  .handler(async ({ data }): Promise<SaveRecipeResult> => {
    const { getDb } = await import("#/lib/db");
    const { assertMember } = await import("./authz");
    const { activeContext } = await import("./recipe-context");
    const { did, householdId } = await activeContext();
    await assertMember(did, householdId);

    return await runPublishExisting(getDb(), { did, householdId }, data.recipeId);
  });

/** A recipe with no public record, as the edit form starts from it. Null when it cannot be edited here. */
export const getRecipeForEdit = createServerFn({ method: "GET" })
  .validator((data: { recipeId: string }) => ({ recipeId: String(data?.recipeId ?? "") }))
  .handler(async ({ data }): Promise<RecipeForEdit | null> => {
    const { getDb } = await import("#/lib/db");
    const { assertMember } = await import("./authz");
    const { activeContext } = await import("./recipe-context");
    const { did, householdId } = await activeContext();
    await assertMember(did, householdId);

    return await runReadForEdit(getDb(), { did, householdId }, data.recipeId);
  });

/** Replace the content of a recipe with no public record. Any member may. */
export const updateRecipe = createServerFn({ method: "POST" })
  .validator((data: UpdateRecipeInput) => data)
  .handler(async ({ data }): Promise<UpdateRecipeResult> => {
    const { getDb } = await import("#/lib/db");
    const { assertMember } = await import("./authz");
    const { activeContext } = await import("./recipe-context");
    const { did, householdId } = await activeContext();
    await assertMember(did, householdId);

    return await runUpdate(getDb(), { did, householdId }, data);
  });

/** Write a draft to the household's space, where its members' other apps can read it. */
export const saveDraftToHousehold = createServerFn({ method: "POST" })
  .validator((data: { recipeId: string }) => ({ recipeId: String(data?.recipeId ?? "") }))
  .handler(async ({ data }): Promise<{ household: HouseholdSync }> => {
    const { getDb } = await import("#/lib/db");
    const { assertMember } = await import("./authz");
    const { activeContext } = await import("./recipe-context");
    const { markBoxStale, pushRecipes } = await import("./household/box-sync");
    const { did, householdId } = await activeContext();
    await assertMember(did, householdId);

    await markBoxStale(getDb(), [data.recipeId], householdId);
    return { household: await pushRecipes(householdId, [data.recipeId]) };
  });

// --- implementation ------------------------------------------------------

import type { Kysely, Sql } from "kysely";
import type { DB } from "#/db/types";

interface Ctx {
  did: string;
  householdId: string;
}

// --- persistRecipeDraft: the shared persistence core (§7.3) --------------

/** Namespace the dedupe keys live under in `recipe_meta` (§5.1, §6). */
export const DEDUPE_NS = "dedupe";

/**
 * The two dedupe keys (§6). `sourceUrlKey` is null when the recipe has no
 * usable source URL — 24% of the reference corpus — which is exactly why
 * `contentFp` is not optional.
 */
export interface DedupeKeys {
  sourceUrlKey: string | null;
  contentFp: string;
}

/**
 * Derive both dedupe keys from a recipe's own content.
 *
 * **Always computed from the submitted record, never accepted from a caller**
 * (§6.1, §7.3). The import review screen lets a user rename a recipe and edit
 * its ingredients *after* the duplicate probe ran, so a key computed anywhere
 * but here describes a recipe that was never saved.
 */
export async function computeDedupeKeys(recipe: { name: string; ingredients?: readonly string[] }, sourceUrl: string | null): Promise<DedupeKeys> {
  const { normalizeSourceUrl, contentFingerprint } = await import("@buttery/recipe-schemas/normalize");
  return {
    sourceUrlKey: normalizeSourceUrl(sourceUrl),
    contentFp: await contentFingerprint(recipe.name, recipe.ingredients ?? []),
  };
}

export interface PersistRecipeDraftInput {
  record: RecipeRecordInput;
  /**
   * Already resolved by the caller via `resolveAttribution` — this function
   * enforces no attribution rule of its own, it just stamps what it is given
   * onto the record before the lexicon gate.
   */
  attribution: RecipeRecord["attribution"];
  /** Provenance. Used only to derive `source_url_key`; attribution was the caller's job. */
  sourceUrl: string | null;
  /**
   * The hero, as an id for bytes the browser already uploaded — never a URL.
   * Null when the caller owns the image pass itself: the batch import runs one
   * bounded, post-commit pass for a whole chunk rather than holding 25
   * row-locked transactions open across 25 bucket round trips (§11).
   */
  image?: RecipeImageInput | null;
}

export type PersistRecipeDraftResult =
  /**
   * `record` is the exact validated, server-stamped record that was written.
   * `saveRecipe` publishes *that* object rather than re-assembling one, so the
   * `createdAt`/`updatedAt` on the PDS match the row byte for byte. The import
   * path never publishes (§7.4) and can ignore it.
   */
  { status: "ok"; recipeId: string; record: RecipeRecord } | { status: "invalid"; issues: FieldIssue[] };

/**
 * Persist one new local recipe — the reusable middle of `saveRecipe`, shared
 * verbatim with the batch import commit path (§7.3, §2.4). Validate → insert →
 * dedupe keys → pending image, and nothing else.
 *
 * Deliberately absent, both by contract:
 *
 * - **No dedupe check.** The two callers check different corpora — `saveRecipe`
 *   probes the public atproto index only when publishing, the import path
 *   probes this household's box — so neither belongs in here.
 * - **No publish.** Publishing is irreversible and attributed; keeping it out
 *   is what makes it structurally impossible for a 341-recipe batch to reach a
 *   PDS (§2.1, §7.4).
 *
 * `db` is a parameter rather than a module-level import so a caller can hand in
 * its own open transaction (the import path commits a chunk atomically) — and
 * so this function needs no dynamic `import()` of `#/lib/db` to stay out of the
 * client bundle.
 */
export const persistRecipeDraft = createServerOnlyFn(async (db: Kysely<DB>, ctx: Ctx, input: PersistRecipeDraftInput): Promise<PersistRecipeDraftResult> => {
  const { ulid } = await import("./household/ids");

  // 1. Assemble the full record + lexicon validation gate.
  const now = new Date().toISOString();
  const full = {
    $type: "exchange.recipe.recipe",
    ...input.record,
    attribution: input.attribution,
    createdAt: now,
    updatedAt: now,
  };
  const validated = validateRecipeRecord(full);
  if (validated.status === "invalid") return { status: "invalid", issues: validated.issues };
  const record = validated.record;

  // 2. Mint the stable ULID id, then write the local rows AND the dedupe keys
  //    in one transaction — a recipe must never exist without its keys, or it
  //    is invisible to every future dedupe pass (§6.6).
  const recipeId = ulid();
  const dedupeKeys = await computeDedupeKeys(record, input.sourceUrl);
  const ownsTransaction = !db.isTransaction;
  await insertLocalRecipe(db, ctx, recipeId, record, dedupeKeys);

  // Enqueue *after* insertLocalRecipe's transaction has committed — a job that
  // started before the commit landed would race it and find no recipe row to
  // read (§9). Best-effort: the `stale` row above is what actually matters.
  //
  // Only when THIS call owns the transaction, though: `db.isTransaction` is the
  // same flag `inTransaction()` (in `insertLocalRecipe`) reads to decide whether
  // to open a new transaction or reuse the caller's. When `db` arrives already
  // inside a transaction — the batch-import commit path hands in its own `trx`
  // (`recipe-import.ts`'s `commitImport`) — `insertLocalRecipe` writes into that
  // same open transaction, which has not committed by the time control returns
  // here. Enqueueing in that case would be the exact race this comment is about,
  // just one call further out: the caller is the only one who knows when ITS
  // commit actually lands, so the caller owns that enqueue. See
  // `runCommitImportChunk`'s post-commit pass for the batch-import side of this.
  if (ownsTransaction) {
    const { enqueueEnrich } = await import("./enrichment-queue");
    await enqueueEnrich(recipeId);
  }

  // 3. The hero: point the recipe at the object the browser uploaded, so a
  //    import saved as a draft keeps its photo and the publish path has bytes to
  //    pipe to the PDS. A hero we cannot get is a recipe with no photo, never a
  //    recipe that borrows one.
  if (input.image) {
    await storeRecipeImage(db, ctx.did, recipeId, input.image, input.record.name);
  }

  return { status: "ok", recipeId, record };
});

const runSave = createServerOnlyFn(async (db: Kysely<DB>, ctx: Ctx, input: SaveRecipeInput): Promise<SaveRecipeResult> => {
  const { sql } = await import("kysely");

  const sourceUrl = input.sourceUrl?.trim() || null;

  // 1. Attribution enforcement (imported → server-built Website; else required).
  const attribution = resolveAttribution(input.record, sourceUrl);
  if (!attribution) {
    return { status: "invalid", issues: [{ path: "attribution", message: "Choose where this recipe came from." }] };
  }

  // 2. Dedupe (publish + import only): block a URL an existing PUBLIC record cites.
  if (input.publish && sourceUrl) {
    const dup = await db
      .selectFrom("recipe_attribution as a")
      .innerJoin("recipe as r", "r.id", "a.recipe_id")
      .select("r.id as id")
      .where("a.kind", "=", "website")
      .where(sql<boolean>`lower(a.url) = lower(${sourceUrl})`)
      .where("r.visibility", "=", "public")
      .where("r.uri", "is not", null)
      .limit(1)
      .executeTakeFirst();
    if (dup) return { status: "duplicate", existingRecipeId: dup.id };
  }

  // 3. Validate + insert + dedupe keys + the hero. One image path for draft and
  //    publish alike: `persistRecipeDraft` always points the recipe at the
  //    object the browser uploaded, and step 5 reads it back from there.
  //    Publishing used to bypass the bucket and hand the create-time bytes
  //    straight to the PDS, which meant the two paths could disagree about what
  //    the image even was.
  const persisted = await persistRecipeDraft(db, ctx, {
    record: input.record,
    attribution,
    sourceUrl,
    image: input.image ?? null,
  });
  if (persisted.status === "invalid") return persisted;
  const { recipeId, record } = persisted;
  const pushToHousehold = async () => {
    const { pushRecipes } = await import("./household/box-sync");
    return await pushRecipes(ctx.householdId, [recipeId]);
  };

  if (!input.publish) {
    return { status: "ok", recipeId, published: false, household: await pushToHousehold() };
  }

  // 4. Publish — gated by the atproto-publishing kill switch. If disabled, the
  //    recipe above is kept and we return without any PDS write.
  const { isAtprotoPublishEnabled } = await import("#/lib/posthog-server");
  if (!(await isAtprotoPublishEnabled(ctx.did))) {
    return { status: "publish_disabled", recipeId, household: await pushToHousehold() };
  }

  // Pipe our stored bytes to the PDS as a blob (if the recipe has an image),
  // write the record with the ULID as rkey, then flip the row public +
  // reconcile the sync tables. An under-scoped grant leaves the saved recipe
  // intact and asks the caller to re-authorize. Either way the household's record
  // comes last, so that it is written once and says how this turned out.
  let scopeErr: ScopeRefusal | null;
  try {
    scopeErr = await publishOrScopeError(db, ctx, recipeId, record);
  } catch (err) {
    await pushToHousehold();
    throw err;
  }
  const household = await pushToHousehold();
  return scopeErr ? { ...scopeErr, household } : { status: "ok", recipeId, published: true, household };
});

interface ScopeRefusal {
  status: "reauth_required";
  recipeId: string;
  missingScope: string | null;
}

/**
 * Run the PDS publish, translating an under-scoped atproto grant into a
 * `reauth_required` result. Any other failure propagates — publishing is
 * all-or-nothing and a real error should surface as one.
 */
async function publishOrScopeError(db: Kysely<DB>, ctx: Ctx, recipeId: string, record: RecipeRecord): Promise<ScopeRefusal | null> {
  const { AtprotoScopeError } = await import("#/lib/atproto/recipe-writes");
  try {
    await publishLocalRecipe(db, ctx, recipeId, record);
    return null;
  } catch (err) {
    if (err instanceof AtprotoScopeError) {
      return { status: "reauth_required", recipeId, missingScope: err.missingScope };
    }
    throw err;
  }
}

const runPublishExisting = createServerOnlyFn(async (db: Kysely<DB>, ctx: Ctx, recipeId: string): Promise<SaveRecipeResult> => {
  if (!recipeId) return { status: "invalid", issues: [{ path: "recipeId", message: "Missing recipe." }] };

  const { pushRecipes } = await import("./household/box-sync");

  // Rebuild the record for the PDS write from the household's own recipe.
  const built = await readBoxedContent(db, ctx, recipeId);
  if (!built) return { status: "invalid", issues: [{ path: "recipeId", message: "Recipe not found." }] };
  if (built.uri) return { status: "ok", recipeId, published: true, household: await pushRecipes(ctx.householdId, [recipeId]) }; // already public

  // Stamp the record's timestamps before validating: `createdAt`/`updatedAt` are
  // required by the lexicon and are the server's to fill in (`recipe-record.ts`),
  // and `readRecipeContent` reads the *author's* columns only. Without this,
  // every publish of an existing recipe fails validation with "Missing required
  // key createdAt" and nothing ever reaches a PDS. This one has never had a public
  // record, so its creation is either the frozen stamp from a previous life or
  // this moment.
  const stampedAt = new Date().toISOString();
  const validated = validateRecipeRecord({ ...built.record, $type: "exchange.recipe.recipe", createdAt: built.createdAt ?? stampedAt, updatedAt: stampedAt });
  if (validated.status === "invalid") return { status: "invalid", issues: validated.issues };

  // Dedupe against a published record for the same source URL (import → publish later).
  if (built.sourceUrl) {
    const { sql } = await import("kysely");
    const dup = await db
      .selectFrom("recipe_attribution as a")
      .innerJoin("recipe as r", "r.id", "a.recipe_id")
      .select("r.id as id")
      .where("a.kind", "=", "website")
      .where(sql<boolean>`lower(a.url) = lower(${built.sourceUrl})`)
      .where("r.visibility", "=", "public")
      .where("r.uri", "is not", null)
      .where("r.id", "!=", recipeId)
      .limit(1)
      .executeTakeFirst();
    if (dup) return { status: "duplicate", existingRecipeId: dup.id };
  }

  // Kill switch — publishing an existing recipe is blocked the same way.
  const { isAtprotoPublishEnabled } = await import("#/lib/posthog-server");
  if (!(await isAtprotoPublishEnabled(ctx.did))) {
    return { status: "publish_disabled", recipeId, household: await pushRecipes(ctx.householdId, [recipeId]) };
  }

  const scopeErr = await publishOrScopeError(db, ctx, recipeId, validated.record);
  const household = await pushRecipes(ctx.householdId, [recipeId]);
  return scopeErr ? { ...scopeErr, household } : { status: "ok", recipeId, published: true, household };
});

// --- editing a recipe with no public record ------------------------------

const PUBLIC_IS_FIXED = "This recipe is public, so it can’t be edited here.";

/**
 * The source URL an import recorded. A recipe that has one keeps the attribution
 * the server derived from it, whatever an edit sends (see `resolveAttribution`).
 */
async function importedFrom(db: Kysely<DB>, recipeId: string, content: RecipeContent): Promise<string | null> {
  const { getRecipeMeta } = await import("./recipe-meta");
  return (await getRecipeMeta(db, recipeId, DEDUPE_NS)).source_url_key ? content.sourceUrl : null;
}

export const runReadForEdit = createServerOnlyFn(async (db: Kysely<DB>, ctx: Ctx, recipeId: string): Promise<RecipeForEdit | null> => {
  const content = await readBoxedContent(db, ctx, recipeId);
  if (!content || content.uri) return null;
  const image = await db.selectFrom("recipe_pending_image").select("object_key").where("recipe_id", "=", recipeId).executeTakeFirst();
  const { presignDownload } = await import("#/lib/blob-storage");
  return {
    recipeId,
    record: content.record,
    sourceUrl: await importedFrom(db, recipeId, content),
    imageUrl: image ? await presignDownload(image.object_key) : null,
  };
});

export const runUpdate = createServerOnlyFn(async (db: Kysely<DB>, ctx: Ctx, input: UpdateRecipeInput): Promise<UpdateRecipeResult> => {
  const { sql } = await import("kysely");
  const { markBoxStale, pushRecipes } = await import("./household/box-sync");
  const { recipeId } = input;

  const result = await db.transaction().execute(async (trx): Promise<{ status: "ok" } | { status: "invalid"; issues: FieldIssue[] }> => {
    // Locked, so that two members saving at once are applied one after the other.
    const locked = await trx.selectFrom("recipe").select("id").where("id", "=", recipeId).forUpdate().executeTakeFirst();
    const before = locked && (await readBoxedContent(trx, ctx, recipeId));
    if (!before) return { status: "invalid", issues: [{ path: "recipeId", message: "Recipe not found." }] };
    if (before.uri) return { status: "invalid", issues: [{ path: "recipeId", message: PUBLIC_IS_FIXED }] };

    const importUrl = await importedFrom(trx, recipeId, before);
    const attribution = importUrl ? before.record.attribution : resolveAttribution(input.record, null);
    if (!attribution) return { status: "invalid", issues: [{ path: "attribution", message: "Choose where this recipe came from." }] };

    const now = new Date().toISOString();
    const validated = validateRecipeRecord({ $type: "exchange.recipe.recipe", ...input.record, attribution, createdAt: before.createdAt ?? now, updatedAt: now });
    if (validated.status === "invalid") return { status: "invalid", issues: validated.issues };
    const { record } = validated;

    await trx
      .updateTable("recipe")
      .set({ ...recipeColumns(record), record_updated_at: record.updatedAt })
      .where("id", "=", recipeId)
      .execute();
    await writeChildren(trx, recipeId, record, sql);
    await writeDerivedState(trx, recipeId, await computeDedupeKeys(record, importUrl));
    await markBoxStale(trx, [recipeId]);
    return { status: "ok" };
  });
  if (result.status === "invalid") return result;

  if (input.image === null) {
    await clearPendingImage(db, recipeId);
    await markBoxStale(db, [recipeId]);
  } else if (input.image) await storeRecipeImage(db, ctx.did, recipeId, input.image, input.record.name);

  const { enqueueEnrich } = await import("./enrichment-queue");
  await enqueueEnrich(recipeId);
  return { status: "ok", household: await pushRecipes(ctx.householdId, [recipeId]) };
});

/**
 * Run `fn` in a transaction, reusing the caller's if there already is one.
 *
 * `Transaction#transaction()` throws in Kysely, so a helper that unconditionally
 * opens one cannot be called from inside a caller's transaction — and the import
 * commit path needs exactly that, to make a chunk atomic.
 */
async function inTransaction<T>(db: Kysely<DB>, fn: (trx: Kysely<DB>) => Promise<T>): Promise<T> {
  if (db.isTransaction) return await fn(db);
  return await db.transaction().execute(fn);
}

// Insert the recipe + all child rows for a new local (unpublished) recipe,
// plus its dedupe keys — one transaction, so a recipe cannot exist without the
// keys that make it findable by every later dedupe pass (§6.6).
async function insertLocalRecipe(db: Kysely<DB>, ctx: Ctx, id: string, record: RecipeRecord, dedupeKeys: DedupeKeys): Promise<void> {
  const { sql } = await import("kysely");
  const { markBoxStale } = await import("./household/box-sync");
  await inTransaction(db, async (trx) => {
    await trx
      .insertInto("recipe")
      .values({
        id,
        origin: "local",
        // Says only that there is no public record, until `publishLocalRecipe`
        // makes one. Whether a household holds it in its space is on the box row.
        visibility: "draft",
        ...recipeColumns(record),
        record_created_at: record.createdAt,
        record_updated_at: record.updatedAt,
      })
      .execute();

    await writeChildren(trx, id, record, sql);

    // Auto-box into the creator's active household, the only one that can read
    // the draft. Idempotent.
    await trx
      .insertInto("household_recipe")
      .values({ household_id: ctx.householdId, recipe_id: id, added_by_did: ctx.did })
      .onConflict((oc) => oc.columns(["household_id", "recipe_id"]).doNothing())
      .execute();
    await markBoxStale(trx, [id], ctx.householdId);

    await writeDerivedState(trx, id, dedupeKeys);
  });
}

/** What Buttery derives from a recipe's content, to be redone whenever that changes. */
async function writeDerivedState(trx: Kysely<DB>, id: string, dedupeKeys: DedupeKeys): Promise<void> {
  const { setRecipeMeta } = await import("./recipe-meta");

  // Dedupe sidecar (§6). A recipe with no usable source URL simply has no
  // `source_url_key` row — an absent key and a null key are the same thing to
  // every reader, and writing null would make the value index carry noise.
  // NEVER published; `recipe_meta` is Buttery-only (§2.3).
  await setRecipeMeta(trx, id, DEDUPE_NS, {
    content_fp: dedupeKeys.contentFp,
    ...(dedupeKeys.sourceUrlKey ? { source_url_key: dedupeKeys.sourceUrlKey } : {}),
  });

  // Mark this recipe's enrichment stale in the same transaction as the recipe
  // itself (§9/D3) — the durable signal that the `enrich` step's fingerprint
  // check (§7.1 step 2) has something new to look at. `classifier_version` and
  // `input_hash` are deliberately left alone: they are what let an unchanged
  // re-save short-circuit back to `status='ok'` without running a classifier.
  // The best-effort enqueue happens after this transaction commits — see
  // `persistRecipeDraft`.
  await trx
    .insertInto("recipe_enrichment")
    .values({ recipe_id: id, status: "stale" })
    .onConflict((oc) => oc.column("recipe_id").doUpdateSet({ status: "stale" }))
    .execute();
}

/** The authored columns of `recipe`, from the record. */
function recipeColumns(record: RecipeRecord) {
  return {
    name: record.name,
    description: record.text ?? null,
    recipe_yield: record.recipeYield ?? null,
    prep_time: record.prepTime ?? null,
    cook_time: record.cookTime ?? null,
    total_time: record.totalTime ?? null,
    prep_time_seconds: durationSeconds(record.prepTime),
    cook_time_seconds: durationSeconds(record.cookTime),
    total_time_seconds: durationSeconds(record.totalTime),
    cooking_method: slugForToken("cooking_method", record.cookingMethod),
    recipe_cuisine: slugForToken("cuisine", record.recipeCuisine),
    recipe_category: slugForToken("category", record.recipeCategory),
    suitable_for_diet: mapDietSlugs(record.suitableForDiet),
    calories: record.nutrition?.calories ?? null,
    fat_content: numOrNull(record.nutrition?.fatContent),
    protein_content: numOrNull(record.nutrition?.proteinContent),
    carbohydrate_content: numOrNull(record.nutrition?.carbohydrateContent),
  };
}

// Re-derive the child rows (ingredient/instruction/keyword/attribution/image/
// search) for a recipe. Delete-then-insert so it works for update too.
async function writeChildren(trx: Kysely<DB>, id: string, record: RecipeRecord, sql: Sql): Promise<void> {
  const ingredients = (record.ingredients ?? []).filter((s) => s.trim());
  const instructions = (record.instructions ?? []).filter((s) => s.trim());
  const keywords = [...new Set((record.keywords ?? []).filter((s) => s.trim()))];

  await trx.deleteFrom("recipe_ingredient").where("recipe_id", "=", id).execute();
  await trx.deleteFrom("recipe_instruction").where("recipe_id", "=", id).execute();
  await trx.deleteFrom("recipe_keyword").where("recipe_id", "=", id).execute();
  await trx.deleteFrom("recipe_attribution").where("recipe_id", "=", id).execute();

  if (ingredients.length) {
    await trx
      .insertInto("recipe_ingredient")
      .values(ingredients.map((text, ordinal) => ({ recipe_id: id, ordinal, text })))
      .execute();
  }
  if (instructions.length) {
    await trx
      .insertInto("recipe_instruction")
      .values(instructions.map((text, ordinal) => ({ recipe_id: id, ordinal, text })))
      .execute();
  }
  if (keywords.length) {
    await trx
      .insertInto("recipe_keyword")
      .values(keywords.map((keyword) => ({ recipe_id: id, keyword })))
      .execute();
  }

  const attr = flattenAttribution(record.attribution);
  if (attr) {
    await trx
      .insertInto("recipe_attribution")
      .values({
        recipe_id: id,
        kind: attr.kind,
        display_name: attr.displayName,
        author: attr.author,
        publisher: attr.publisher,
        url: attr.url,
        license: attr.license,
        raw: JSON.stringify(attr.raw),
      })
      .execute();
  }

  // Weighted search document (A=name, B=facets+attribution, C=ingredients,
  // D=description+instructions) — mirrors the cron's UPSERT_SEARCH_SQL.
  const vocabLabels = [
    labelForSlug("cooking_method", slugForToken("cooking_method", record.cookingMethod)),
    labelForSlug("cuisine", slugForToken("cuisine", record.recipeCuisine)),
    labelForSlug("category", slugForToken("category", record.recipeCategory)),
    ...(mapDietSlugs(record.suitableForDiet ?? []) ?? []).map((s) => labelForSlug("diet", s)),
  ].filter(Boolean) as string[];
  const attrText = attr ? [attr.displayName, attr.author, attr.publisher].filter(Boolean).join(" ") : "";
  const facets = [...keywords, ...vocabLabels, attrText].filter(Boolean).join(" ");
  const dText = [record.text ?? "", ...instructions].join(" ");

  await trx
    .insertInto("recipe_search")
    .values({
      recipe_id: id,
      search_tsv: sql`setweight(to_tsvector('english', ${record.name}), 'A') || setweight(to_tsvector('english', ${facets}), 'B') || setweight(to_tsvector('english', ${ingredients.join(" ")}), 'C') || setweight(to_tsvector('english', ${dText}), 'D')`,
    })
    .onConflict((oc) => oc.column("recipe_id").doUpdateSet({ search_tsv: sql`excluded.search_tsv` }))
    .execute();
}

// --- the pending hero ----------------------------------------------------
//
// A recipe image is an atproto blob on the author's own PDS (published) or an
// object in Buttery's bucket (everything before that). There is no third case:
// a URL on someone else's host is not a thing we store and not a thing we hand
// a browser as an `<img src>`. The three functions below are the whole of it —
// point a recipe at an upload, read it back for publish, drop it.

/**
 * Point a recipe at bytes the browser already uploaded.
 *
 * The object does not move. It landed at `uploads/<account>/<uploadId>` when the
 * browser PUT it there, and the row records that key — the previous design
 * copied it to `pending/<recipeId>` through this server's memory, which is a
 * megabyte of get-and-put to buy a key shape nothing reads.
 *
 * `did` is the session's, and the key is derived from it: the wire only ever
 * carries the id half, so one account cannot claim another's upload by guessing
 * an id (see `uploadKey`).
 *
 * The HEAD is not a formality. The browser reporting success is not evidence the
 * bucket agreed, and the bucket's `ContentType` is the type SigV4 actually bound
 * the upload to — so the row records what the bucket holds rather than what the
 * last request claimed. That is what replaced magic-byte sniffing: with the
 * bytes never passing through here there is nothing to sniff, and a signature is
 * a stronger promise than a header anyway.
 *
 * Returns whether an image ended up stored; every caller treats `false` as "this
 * recipe has no photo", never as an error, because the recipe row is already
 * committed by the time this runs and a dead hero must not take it down.
 *
 * Exported for the batch import commit path (§11): it runs this as a bounded,
 * **post-commit** pass rather than letting `persistRecipeDraft` do it inline, so
 * a chunk of 25 never holds 25 row-locked transactions open across 25 bucket
 * round trips. Same function either way — one image path, one guard, one cap.
 */
export async function storeRecipeImage(db: Kysely<DB>, did: string, recipeId: string, image: RecipeImageInput, alt: string | null): Promise<boolean> {
  const { isAllowedImageMime, isValidUploadId } = await import("#/lib/recipe-image");
  const { deleteBlob, headBlob, uploadKey } = await import("#/lib/blob-storage");
  if (!isValidUploadId(image.uploadId)) return false;

  const objectKey = uploadKey(did, image.uploadId);
  const head = await headBlob(objectKey);
  if (!head || !isAllowedImageMime(head.mime)) return false;

  const row = { object_key: objectKey, mime: head.mime, alt: image.alt ?? alt ?? null, source_url: image.sourceUrl ?? null };
  const previous = await db.selectFrom("recipe_pending_image").select("object_key").where("recipe_id", "=", recipeId).executeTakeFirst();
  await db
    .insertInto("recipe_pending_image")
    .values({ recipe_id: recipeId, ...row })
    .onConflict((oc) => oc.column("recipe_id").doUpdateSet(row))
    .execute();

  // The photo is part of the household's record too.
  const { markBoxStale } = await import("./household/box-sync");
  await markBoxStale(db, [recipeId]);

  // The replaced object has no reader left. Best-effort and *after* the row
  // moves: an orphan costs storage, deleting first and failing to write loses a
  // photo the user still has.
  if (previous && previous.object_key !== objectKey) await deleteBlob(previous.object_key).catch(() => {});
  return true;
}

/**
 * The bytes behind a recipe's pending hero, or null if it has none.
 *
 * The one place a recipe image passes through this server, and it exists for the
 * one hop a browser cannot make: publish, which uploads them to the author's PDS
 * as a blob. Everything that merely *renders* the image gets a signed URL and
 * reads it off the bucket directly.
 */
async function readPendingImage(db: Kysely<DB>, recipeId: string): Promise<{ bytes: Uint8Array; mime: string; alt: string | null } | null> {
  const row = await db.selectFrom("recipe_pending_image").select(["object_key", "mime", "alt"]).where("recipe_id", "=", recipeId).executeTakeFirst();
  if (!row) return null;
  const { getBlob } = await import("#/lib/blob-storage");
  try {
    return { bytes: await getBlob(row.object_key), mime: row.mime, alt: row.alt };
  } catch {
    // The row promised an object that is not there. Nothing to publish; the
    // caller treats it as "no image".
    return null;
  }
}

/** Drop a recipe's pending hero — pointer row first, then the bytes. */
async function clearPendingImage(db: Kysely<DB>, recipeId: string): Promise<void> {
  const { deleteBlob } = await import("#/lib/blob-storage");
  const row = await db.selectFrom("recipe_pending_image").select("object_key").where("recipe_id", "=", recipeId).executeTakeFirst();
  await db.deleteFrom("recipe_pending_image").where("recipe_id", "=", recipeId).execute();
  if (row) await deleteBlob(row.object_key).catch(() => {});
}

/**
 * Publish a local recipe to the PDS and reconcile all local state.
 *
 * The image half is one sentence long: **our bytes go to the PDS.** There is no
 * create-time byte path and no fetch-from-the-origin path here — both existed,
 * and between them the record that reached a user's repo could be built from
 * bytes nothing had ever stored. The recipe already points at one object
 * (`storeRecipeImage`), so publish reads that, uploads it as a blob, and deletes
 * it once the record is written.
 */
async function publishLocalRecipe(db: Kysely<DB>, ctx: Ctx, recipeId: string, record: RecipeRecord): Promise<void> {
  const { sql } = await import("kysely");
  const { getBlobCidString } = await import("@atproto/lex");
  const { createRecipe, uploadRecipeImage } = await import("#/lib/atproto/recipe-writes");
  const { markBoxStale } = await import("./household/box-sync");

  const pending = await readPendingImage(db, recipeId);
  const imageAlt = pending?.alt ?? null;

  // Build the record to publish (attach the blob embed if we have an image).
  let toPublish: Omit<RecipeRecord, "$type" | "createdAt" | "updatedAt"> & Partial<Pick<RecipeRecord, "createdAt" | "updatedAt">> = stripStamps(record);
  let imageBlobMeta: { cid: string; mime: string; size: number } | null = null;
  if (pending) {
    const blob = await uploadRecipeImage(ctx.did, pending.bytes, pending.mime);
    imageBlobMeta = { cid: getBlobCidString(blob), mime: blob.mimeType, size: pending.bytes.byteLength };
    toPublish = {
      ...toPublish,
      embed: { $type: "exchange.recipe.recipe#imagesEmbed", images: [{ alt: imageAlt ?? "", image: blob }] },
    };
  }

  // Write to the PDS, pinning the rkey to our ULID so recipe.id === rkey.
  const { uri, cid, rev } = await createRecipe(ctx.did, toPublish, recipeId);
  const publishedAt = new Date().toISOString();

  await db.transaction().execute(async (trx) => {
    // The recipe row before its children, as an edit takes them, or the two deadlock.
    await trx.selectFrom("recipe").select("id").where("id", "=", recipeId).forUpdate().execute();
    // The content too: a member may have edited it since `record` was read, and
    // the row has to say what the public record says.
    await writeChildren(trx, recipeId, record, sql);
    await trx
      .updateTable("recipe")
      .set({ ...recipeColumns(record), visibility: "public", did: ctx.did, rkey: recipeId, uri, cid, rev, published_at: publishedAt })
      .where("id", "=", recipeId)
      .execute();
    // The household's record now points at the public one instead of holding the recipe.
    await markBoxStale(trx, [recipeId]);

    // Persist the published image as a rendered recipe_image row (renders via CDN).
    await trx.deleteFrom("recipe_image").where("recipe_id", "=", recipeId).execute();
    if (imageBlobMeta) {
      await trx
        .insertInto("recipe_image")
        .values({
          recipe_id: recipeId,
          ordinal: 0,
          alt: imageAlt,
          blob_cid: imageBlobMeta.cid,
          blob_mime: imageBlobMeta.mime,
          blob_size: imageBlobMeta.size,
          aspect_w: null,
          aspect_h: null,
        })
        .execute();
    }

    // Anti-dupe reconcile (plan §A2.8): seed the cron's bookkeeping so the next
    // sweep treats our record as already-synced. The raw row matches (did, rkey);
    // the rendered row already exists with id === rkey, so the cron's rev-guarded
    // upsert falls through to RECONCILE_LOCAL (cid/rev only) — never a duplicate.
    await trx
      .insertInto("atproto_repo")
      .values({ did: ctx.did })
      .onConflict((oc) => oc.column("did").doNothing())
      .execute();
    await trx
      .insertInto("atproto_collection_recipe")
      .values({
        did: ctx.did,
        rkey: recipeId,
        uri,
        cid,
        rev: rev ?? "",
        name: record.name,
        validation_status: "valid",
        record: JSON.stringify({ ...toPublish, $type: "exchange.recipe.recipe", createdAt: record.createdAt, updatedAt: record.updatedAt }),
        record_created_at: record.createdAt,
        record_updated_at: record.updatedAt,
      })
      .onConflict((oc) =>
        oc.columns(["did", "rkey"]).doUpdateSet({
          cid,
          rev: rev ?? "",
          uri,
          record: sql`excluded.record`,
        }),
      )
      .execute();

    // Mark stale in the same transaction as the publish (§9/D3), same as
    // insertLocalRecipe. Publishing never changes name or ingredients, so the
    // fingerprint the `enrich` step compares against will still match and it
    // will return `{status:"unchanged"}` without running a classifier — but
    // marking stale here is still correct, and cheap enough not to special-case.
    await trx
      .insertInto("recipe_enrichment")
      .values({ recipe_id: recipeId, status: "stale" })
      .onConflict((oc) => oc.column("recipe_id").doUpdateSet({ status: "stale" }))
      .execute();
  });

  // Enqueue *after* the transaction above has committed, same reasoning as
  // persistRecipeDraft — a job that started mid-transaction could read a
  // recipe still mid-publish.
  const { enqueueEnrich } = await import("./enrichment-queue");
  await enqueueEnrich(recipeId);

  // The image now lives on the PDS as a blob and renders from an atproto CDN
  // (`recipe_image` above); our pre-publish copy has no reader left. Dropped
  // after the transaction commits, and best-effort: an orphan object costs
  // storage, whereas clearing it inside the transaction would delete bytes a
  // rollback still needed.
  await clearPendingImage(db, recipeId);
}

/** A recipe's content, if it is boxed in the caller's active household. */
async function readBoxedContent(db: Kysely<DB>, ctx: Ctx, recipeId: string): Promise<RecipeContent | null> {
  const boxed = await db.selectFrom("household_recipe").select("recipe_id").where("household_id", "=", ctx.householdId).where("recipe_id", "=", recipeId).executeTakeFirst();
  if (!boxed) return null;
  const { readRecipeContent } = await import("./recipe-content");
  return await readRecipeContent(db, recipeId);
}

// --- small helpers -------------------------------------------------------

function stripStamps(record: RecipeRecord): Omit<RecipeRecord, "$type" | "createdAt" | "updatedAt"> & Partial<Pick<RecipeRecord, "createdAt" | "updatedAt">> {
  const { $type: _t, createdAt, updatedAt, ...rest } = record;
  return { ...rest, createdAt, updatedAt };
}

function mapDietSlugs(tokens: readonly string[] | undefined): string[] | null {
  if (!tokens?.length) return null;
  const slugs = tokens.map((t) => slugForToken("diet", t)).filter(Boolean) as string[];
  return slugs.length ? slugs : null;
}

function numOrNull(v: string | number | null | undefined): string | null {
  if (v == null) return null;
  const s = String(v);
  return s.length && !Number.isNaN(Number(s)) ? s : null;
}
