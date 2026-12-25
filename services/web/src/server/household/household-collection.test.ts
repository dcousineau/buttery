import { describe, expect, it } from "vitest";
import { buildHouseholdCollection } from "./household-collection";

const facts = {
  name: "Weeknights",
  description: "Quick ones",
  items: [
    { savedRecipe: "3lbtestrecipe2", addedBy: "did:plc:ewvi7nxzyoun6zhxrhs64oiz", addedAt: new Date("2026-12-02T00:00:00Z") },
    { savedRecipe: "3lbtestrecipe1", addedBy: "did:plc:ewvi7nxzyoun6zhxrhs64oiz", addedAt: new Date("2026-12-01T00:00:00Z") },
  ],
  createdAt: new Date("2026-11-01T00:00:00Z"),
  updatedAt: new Date("2026-12-03T00:00:00Z"),
};

describe("buildHouseholdCollection", () => {
  it("lists the recipes by record key, in the order given", () => {
    expect(buildHouseholdCollection(facts)).toEqual({
      status: "ok",
      record: {
        $type: "recipes.buttery.collection",
        name: "Weeknights",
        description: "Quick ones",
        items: [
          { savedRecipe: "3lbtestrecipe2", addedBy: "did:plc:ewvi7nxzyoun6zhxrhs64oiz", addedAt: "2026-12-02T00:00:00.000Z" },
          { savedRecipe: "3lbtestrecipe1", addedBy: "did:plc:ewvi7nxzyoun6zhxrhs64oiz", addedAt: "2026-12-01T00:00:00.000Z" },
        ],
        createdAt: "2026-11-01T00:00:00.000Z",
        updatedAt: "2026-12-03T00:00:00.000Z",
      },
    });
  });

  it("leaves out a description there is none of, and allows an empty collection", () => {
    const built = buildHouseholdCollection({ ...facts, description: null, items: [] });
    expect(built).toMatchObject({ status: "ok", record: { items: [] } });
    expect(built).not.toHaveProperty("record.description");
  });

  it("refuses a recipe with no record key, rather than dropping it", () => {
    const built = buildHouseholdCollection({ ...facts, items: [{ ...facts.items[0], savedRecipe: null }] });
    expect(built).toMatchObject({ status: "invalid", issues: [{ path: "items.0.savedRecipe" }] });
  });
});
