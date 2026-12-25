import { describe, expect, it } from "vitest";
import { groupHandle, groupRolesFor, HOUSEHOLD_SPACE_POLICY, membershipRecord } from "./group-mapping";
import { ulid } from "./ids";

describe("household to group mapping", () => {
  it("maps owner to admin, and always includes member", () => {
    expect(groupRolesFor("owner")).toEqual(["admin", "member"]);
    expect(groupRolesFor("member")).toEqual(["member"]);
  });

  it("makes the handle from the household id: one lowercase label under the host's domain", () => {
    expect(groupHandle("01KABCDEFGHJKMNPQRSTVWXYZ0", ".household.test")).toBe("01kabcdefghjkmnpqrstvwxyz0.household.test");
    expect(groupHandle(ulid(), ".household.test")).toMatch(/^[0-9a-z]{26}\.household\.test$/);
  });

  it("dates a membership from when the person joined", () => {
    expect(membershipRecord("member", new Date("2026-12-25T10:00:00Z"))).toEqual({
      $type: "org.atgrp.membership",
      roles: ["member"],
      createdAt: "2026-12-25T10:00:00.000Z",
    });
  });

  it("lets members write as the group only, and nobody else read", () => {
    expect(HOUSEHOLD_SPACE_POLICY.publicRead).toBe(false);
    for (const grant of HOUSEHOLD_SPACE_POLICY.grants) {
      expect(grant).toMatchObject({ read: true, write: false, permissions: ["space:recipes.buttery.household?collection=*"] });
    }
  });
});
