import { describe, expect, it } from "vitest";
import { NODE_H, flattenJson, layoutProtocol } from "./protocol-layout";
import type { ProtocolNode, ProtocolNodeKind } from "./protocol-types";

const node = (id: string, kind: ProtocolNodeKind): ProtocolNode => ({
  id,
  kind,
  type: "t",
  name: id,
  did: null,
  where: "",
  state: "present",
  stateNote: "",
  address: null,
  record: null,
  recordError: null,
  index: null,
});

describe("layoutProtocol", () => {
  const nodes = [
    node("group", "group"),
    node("membership", "membership"),
    node("space", "space"),
    node("saved-recipe", "saved-recipe"),
    node("c1", "collection"),
    node("c2", "collection"),
    node("public-recipe", "public-recipe"),
  ];
  const edge = (from: string, to: string) => ({ from, to, label: "x", missing: false });
  const layout = layoutProtocol(nodes, [edge("group", "membership"), edge("space", "saved-recipe"), edge("c1", "saved-recipe"), edge("nowhere", "space")]);
  const at = (id: string) => layout.nodes.find((p) => p.node.id === id)!;

  it("reads left to right: group, space, collections, savedRecipe, public recipe", () => {
    const xs = ["group", "space", "c1", "saved-recipe", "public-recipe"].map((id) => at(id).x);
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
    expect(new Set(xs).size).toBe(5);
  });

  it("keeps the top row clear between the space and the savedRecipe", () => {
    expect(at("space").y).toBe(0);
    expect(at("saved-recipe").y).toBe(0);
    expect(at("c1").y).toBeGreaterThanOrEqual(NODE_H);
    expect(at("c2").y).toBeGreaterThan(at("c1").y);
  });

  it("puts no two records in one place", () => {
    expect(new Set(layout.nodes.map((p) => `${p.x},${p.y}`)).size).toBe(nodes.length);
  });

  it("drops an edge whose end is not in the diagram, and draws a same-column edge straight", () => {
    expect(layout.edges).toHaveLength(3);
    expect(layout.edges[0]?.path).not.toContain("C");
    expect(layout.edges[1]?.path).toContain("C");
  });
});

describe("flattenJson", () => {
  it("gives one row per leaf, keyed by path", () => {
    expect(flattenJson({ a: 1, b: { c: null, d: [true, { e: "x" }] }, empty: [], none: {} })).toEqual([
      { path: "a", value: "1" },
      { path: "b.c", value: "null" },
      { path: "b.d[0]", value: "true" },
      { path: "b.d[1].e", value: "x" },
      { path: "empty", value: "[]" },
      { path: "none", value: "{}" },
    ]);
  });
});
