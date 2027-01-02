import { HOUSEHOLD_SPACE_NSID } from "@buttery/lexicons/household";
import type { Role } from "./errors";

/**
 * How a Buttery household is spelled as an Atmosphere Group. Pure.
 */

/** The spaces every group is born with, and the records Buttery writes in them. */
export const ABOUT_NSID = "org.atgrp.about";
export const MEMBERSHIP_NSID = "org.atgrp.membership";
export const metaSpaceRef = (groupDid: string) => `at:space/${groupDid}/org.atgrp.meta/self`;
export const membersSpaceRef = (groupDid: string) => `at:space/${groupDid}/org.atgrp.members/self`;

/**
 * Buttery's `owner` is the group's `admin`. The host insists every membership
 * also names `member`.
 */
export function groupRolesFor(role: Role): string[] {
  return role === "owner" ? ["admin", "member"] : ["member"];
}

/**
 * The handle a group got before households could pick one. No new group is given
 * it, but one that has it keeps it, and must still be found by it. `domain` is the
 * host's handle suffix, with its leading dot.
 */
export function idHandle(householdId: string, domain: string): string {
  return `${householdId.toLowerCase()}${domain}`;
}

export function membershipRecord(role: Role, joinedAt: Date) {
  return { $type: MEMBERSHIP_NSID, roles: groupRolesFor(role), createdAt: joinedAt.toISOString() };
}

/**
 * Members read the household space and write in it as the group, never as
 * themselves, so a member who leaves takes nothing with them. A permission must
 * name collections: without `?collection=*` the host accepts the policy and then
 * refuses every write.
 */
export const HOUSEHOLD_SPACE_POLICY = {
  $type: "org.atgrp.policy",
  publicRead: false,
  grants: ["member", "admin"].map((role) => ({ role, read: true, write: false, permissions: [`space:${HOUSEHOLD_SPACE_NSID}?collection=*`] })),
};
