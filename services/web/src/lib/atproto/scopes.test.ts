import { describe, expect, it } from "vitest";
import { CLIENT_SCOPE, GROUP_SCOPE, PERSON_HOST_METHODS, PERSONAL_SCOPE } from "./scopes";

const parts = (scope: string) => scope.split(" ");

describe("OAuth scopes", () => {
  it("lets a person publish recipes and call each host method", () => {
    expect(parts(PERSONAL_SCOPE)).toEqual([
      "atproto",
      "repo:exchange.recipe.recipe",
      "repo:exchange.recipe.collection",
      "blob:image/*",
      ...PERSON_HOST_METHODS.map((method) => `rpc:${method}?aud=*`),
    ]);
  });

  it("never asks a person for a space, or a group for its public repo", () => {
    expect(PERSONAL_SCOPE).not.toContain("space:");
    expect(GROUP_SCOPE).not.toContain("repo:");
  });

  it("asks a group for its household space, including permission to create it", () => {
    expect(parts(GROUP_SCOPE)).toContain("space:recipes.buttery.household");
    expect(parts(GROUP_SCOPE)).toContain("space:recipes.buttery.household?manage=create&manage=update&manage=delete");
  });

  it("declares the union once each, so either request only narrows it", () => {
    const declared = parts(CLIENT_SCOPE);
    expect(new Set(declared).size).toBe(declared.length);
    expect(declared).toEqual(expect.arrayContaining([...parts(PERSONAL_SCOPE), ...parts(GROUP_SCOPE)]));
  });
});
