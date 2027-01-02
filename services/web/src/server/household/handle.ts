import type { HandleCheck } from "#/lib/api/types";
import { getDb } from "#/lib/db";
import { describeGroupHost, isAddressFree } from "#/lib/atproto/group-host";
import { HANDLE_LABEL_MAX } from "#/lib/household-handle";

/**
 * Whether a household may have a handle, and finding one that it may. The host
 * says what is taken or reserved; Postgres says what another household has already
 * been promised but not yet asked the host for.
 */

/** `householdId` is the household asking, whose own promise does not count against it. */
export async function isHandleFree(handle: string, householdId?: string): Promise<boolean> {
  const promised = await getDb()
    .selectFrom("household")
    .select("id")
    .where("group_handle", "=", handle)
    .$if(householdId !== undefined, (qb) => qb.where("id", "!=", householdId as string))
    .executeTakeFirst();
  return !promised && (await isAddressFree(handle));
}

/** Is this label free? `label` must have passed `parseHandleLabel`. */
export async function checkHandle(label: string, householdId?: string): Promise<HandleCheck> {
  const { handleDomain } = await describeGroupHost();
  return { label, domain: handleDomain, available: await isHandleFree(`${label}${handleDomain}`, householdId) };
}

/** `label`, or when that is taken the first free one like it. */
export async function findFreeHandle(label: string, householdId?: string): Promise<HandleCheck> {
  let check = await checkHandle(label, householdId);
  for (const suffix of suffixes()) {
    if (check.available) break;
    check = await checkHandle(`${label.slice(0, HANDLE_LABEL_MAX - suffix.length).replace(/-+$/, "")}${suffix}`, householdId);
  }
  return check;
}

/** Counting on is easiest to read, but a common name could count for a long time. */
function* suffixes(): Generator<string> {
  for (const n of [2, 3, 4]) yield `-${n}`;
  for (let i = 0; i < 3; i++) yield `-${crypto.randomUUID().slice(0, 4)}`;
}
