import { parseSearchWith } from "@tanstack/react-router";
import { expect, it } from "vitest";
import { householdFormPath, readHouseholdFormSearch } from "./household-form-search";

it("brings a form back through the URL as it was, even when it looks like a number", () => {
  const form = { create: "123 & co", handle: "123" };
  const search = householdFormPath("/settings/household", form).split("?")[1];
  expect(readHouseholdFormSearch(parseSearchWith(JSON.parse)(`?${search}`))).toEqual(form);
  expect(readHouseholdFormSearch({ create: 5, other: "x" })).toEqual({});
});
