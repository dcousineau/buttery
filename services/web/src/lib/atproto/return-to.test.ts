import { describe, expect, it } from "vitest";
import { safeReturnTo } from "./return-to";

describe("safeReturnTo", () => {
  it("keeps a path on this site, with its search", () => {
    expect(safeReturnTo("/onboarding?create=The%20lake%20house")).toBe("/onboarding?create=The%20lake%20house");
    expect(safeReturnTo("/invite/abc-123")).toBe("/invite/abc-123");
  });

  it.each(["https://evil.example/", "//evil.example", "/\\evil.example", "/\t/evil.example", "/.//evil.example", "javascript:alert(1)", "", null, undefined, 7])(
    "sends %j to the home page",
    (value) => {
      expect(safeReturnTo(value)).toBe("/");
    },
  );
});
