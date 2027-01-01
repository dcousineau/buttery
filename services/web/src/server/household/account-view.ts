import { getDb } from "#/lib/db";
import { describeGroupHost } from "#/lib/atproto/group-host";
import type { AccountStanding, HouseholdAccountView } from "#/lib/api/types";
import { type GroupRef, findUnfinishedGroup, isInGroup, loadHouseholdGroup } from "./group";
import { idHandle } from "./group-mapping";
import { hasGranted } from "./join";
import { contentLeft, conversionPreview } from "./migrate";

/**
 * The account as the household's settings page shows it to `viewerDid`. Works
 * while the host is down. AUTHORIZATION IS THE CALLER'S: run `assertMember` first.
 */
export async function readHouseholdAccount(householdId: string, viewerDid: string): Promise<HouseholdAccountView> {
  const group = await loadHouseholdGroup(householdId);
  const household = await getDb().selectFrom("household").select(["id", "group_handle"]).where("id", "=", householdId).executeTakeFirstOrThrow();
  if (!group) {
    return {
      state: "none",
      unfinishedHandle: (await findUnfinishedGroup(household).catch(() => null))?.handle ?? null,
      preview: await conversionPreview(householdId, viewerDid),
    };
  }
  const host = household.group_handle ? null : await describeGroupHost().catch(() => null);
  const connectedBy = await getDb().selectFrom("user").select("handle").where("did", "=", group.authorizedByDid).executeTakeFirst();
  const { recipes, collections } = await contentLeft(householdId);
  return {
    state: group.state,
    did: group.groupDid,
    handle: household.group_handle ?? (host && idHandle(householdId, host.handleDomain)),
    connectedByHandle: connectedBy?.handle ?? null,
    you: await standing(group, viewerDid),
    unsynced: { recipes, collections },
  };
}

async function standing(group: GroupRef, did: string): Promise<AccountStanding> {
  // Joining needs the group's session to admit them.
  if (group.state !== "active") return null;
  try {
    if (await isInGroup(group, did)) return "in";
  } catch (err) {
    console.error(`[household] could not tell whether ${did} is in the group of household ${group.householdId}:`, err);
    return null;
  }
  return (await hasGranted(did, ["org.atgrp.requestJoin"])) ? "can_join" : "needs_sign_in";
}
