// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { convertBannerDismissedKey, dismissConvertBanner } from "./convert-banner-dismissal";

describe("convert banner dismissal", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("keys by household", () => {
    expect(convertBannerDismissedKey("a")).not.toBe(convertBannerDismissedKey("b"));
  });

  it("persists the dismissal for that household only", () => {
    dismissConvertBanner("h1");
    expect(localStorage.getItem(convertBannerDismissedKey("h1"))).toBe("true");
    expect(localStorage.getItem(convertBannerDismissedKey("h2"))).toBeNull();
  });

  it("does not throw when storage does", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(() => dismissConvertBanner("h3")).not.toThrow();
  });
});
