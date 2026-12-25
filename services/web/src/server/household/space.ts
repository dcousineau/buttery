import type { Kysely } from "kysely";
import type { DB } from "#/db/types";
import { getDb } from "#/lib/db";
import { GroupHostError } from "#/lib/atproto/group-host-errors";
import { xrpcPath } from "#/lib/atproto/group-host-url";
import { HouseholdNeedsReauthError } from "./errors";
import { type GroupRef, callAsHousehold, fetchAsHousehold } from "./group";
import { ulid } from "./ids";

/**
 * Records in a household's space: writing them, and the deletes owed to it.
 *
 * Knows nothing about recipes or collections. What a record says, and which rows
 * owe one, belongs to the module that owns those rows (`box-sync.ts` for the
 * recipe box). AUTHORIZATION IS THE CALLER'S, as in `group.ts`.
 */

/** Create or replace a record. The host has no compare-and-swap: the last write wins. */
export async function putHouseholdRecord(group: GroupRef, collection: string, rkey: string, record: Record<string, unknown>): Promise<{ cid: string }> {
  return callAsHousehold<{ cid: string }>(group, "com.atproto.space.putRecord", {
    input: { space: group.spaceRef, repo: group.groupDid, collection, rkey, record },
  });
}

/** An atproto blob reference, as JSON. */
export interface BlobJson {
  $type: "blob";
  ref: { $link: string };
  mimeType: string;
  size: number;
}

/** Give the household's repo an image. The host drops it unless a record refers to it within a day. */
export async function uploadHouseholdImage(group: GroupRef, bytes: Uint8Array, mime: string): Promise<BlobJson> {
  const res = await fetchAsHousehold(group, xrpcPath("com.atproto.repo.uploadBlob"), {
    method: "POST",
    headers: { "content-type": mime },
    body: new Uint8Array(bytes),
  });
  return ((await res.json()) as { blob: BlobJson }).blob;
}

/**
 * Whether a failed write says something about the household or the host, so that
 * trying the next record now would fail the same way. Otherwise the host refused
 * this one record.
 */
export function stopsTheRest(err: unknown): boolean {
  if (err instanceof HouseholdNeedsReauthError) return true;
  if (err instanceof GroupHostError) return err.status === 0 || err.status === 401 || err.status === 403 || err.status === 429 || err.status >= 500;
  return false;
}

/** A record that has to go, because the row it stood for has gone. */
export interface OwedDelete {
  id: string;
  collection: string;
  rkey: string;
}

/**
 * Remember that a record has to go. Pass the transaction that deletes its row.
 *
 * Asking again for the same record replaces the entry's id, so a delete already
 * on its way cannot clear a request made after it.
 */
export async function oweDelete(db: Kysely<DB>, householdId: string, collection: string, rkey: string): Promise<OwedDelete> {
  const id = ulid();
  await db
    .insertInto("household_space_pending_delete")
    .values({ id, household_id: householdId, collection, rkey })
    .onConflict((oc) => oc.columns(["household_id", "collection", "rkey"]).doUpdateSet({ id }))
    .execute();
  return { id, collection, rkey };
}

/** Delete the record, then the note to do so. Succeeds when the record is already gone. */
export async function settleDelete(group: GroupRef, owed: OwedDelete): Promise<void> {
  await callAsHousehold(group, "com.atproto.space.deleteRecord", {
    input: { space: group.spaceRef, repo: group.groupDid, collection: owed.collection, rkey: owed.rkey },
  });
  await getDb().deleteFrom("household_space_pending_delete").where("id", "=", owed.id).execute();
}

/** The deletes this household still owes, oldest first. */
export async function listOwedDeletes(householdId: string, limit: number): Promise<OwedDelete[]> {
  return getDb()
    .selectFrom("household_space_pending_delete")
    .select(["id", "collection", "rkey"])
    .where("household_id", "=", householdId)
    .orderBy("created_at")
    .limit(limit)
    .execute();
}
