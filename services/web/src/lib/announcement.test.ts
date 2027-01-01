import { describe, expect, it } from "vitest";
import { announcementPhase, announcementSchema } from "./announcement";
import { announcementFolds } from "./announcement-folds";

const base = { id: "shared-lists", tone: "news", title: "Shared grocery lists are here", dismissible: true };
const accepts = (extra: object) => announcementSchema.safeParse({ ...base, ...extra }).success;

describe("announcementSchema", () => {
  it("accepts the minimum and rejects unknown fields", () => {
    expect(accepts({})).toBe(true);
    expect(accepts({ colour: "red" })).toBe(false);
  });

  it.each(["/recipes", "/", "https://status.example.com/x"])("allows the link %s", (href) => {
    expect(accepts({ cta: { label: "Go", href } })).toBe(true);
  });

  it.each(["javascript:alert(1)", "//evil.example", "/\\evil.example", "http://example.com", "recipes", "/a b"])("refuses the link %s", (href) => {
    expect(accepts({ cta: { label: "Go", href } })).toBe(false);
  });

  it("requires an offset on times, and the end after the start", () => {
    expect(accepts({ startsAt: "2027-01-02T09:00:00" })).toBe(false);
    expect(accepts({ startsAt: "2027-01-02T09:00:00-05:00", endsAt: "2027-01-02T15:00:00Z" })).toBe(true);
    expect(accepts({ startsAt: "2027-01-02T09:00:00-05:00", endsAt: "2027-01-02T13:00:00Z" })).toBe(false);
  });
});

it("includes the start instant and excludes the end instant", () => {
  const window = { startsAt: "2027-01-02T00:00:00Z", endsAt: "2027-01-03T00:00:00Z" };
  const at = (iso: string) => announcementPhase(window, Date.parse(iso));
  expect(at("2027-01-01T23:59:59Z")).toBe("scheduled");
  expect(at("2027-01-02T00:00:00Z")).toBe("live");
  expect(at("2027-01-03T00:00:00Z")).toBe("ended");
  expect(announcementPhase({}, 0)).toBe("live");
});

it("folds only long copy that has a body", () => {
  expect(announcementFolds({ title: "Short", body: "Also short" })).toBe(false);
  expect(announcementFolds({ title: "Short", body: "x".repeat(120) })).toBe(true);
  expect(announcementFolds({ title: "x".repeat(120) })).toBe(false);
});
