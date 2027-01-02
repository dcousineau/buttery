import type { JsonValue, ProtocolEdge, ProtocolNode, ProtocolNodeKind } from "./protocol-types";

/**
 * Where each record sits in the "Recipe Protocol" diagram, and the flat rows of
 * the raw-data table. Pure, so it is tested without a DOM.
 *
 * The diagram reads left to right, from who owns the data to the recipe itself:
 *
 *   group ── space ──────────── savedRecipe ── public recipe
 *     │         └─ collection ──┘
 *   members
 *
 * The savedRecipe sits alone on the top row, so the space's line to it crosses
 * no collection.
 */

export const NODE_W = 208;
export const NODE_H = 92;
const GAP_X = 96;
const GAP_Y = 28;

const COLUMN: Record<ProtocolNodeKind, number> = { group: 0, membership: 0, space: 1, collection: 2, "saved-recipe": 3, "public-recipe": 4 };

export interface PlacedNode {
  node: ProtocolNode;
  x: number;
  y: number;
}

export interface PlacedEdge {
  edge: ProtocolEdge;
  /** An SVG path from the source's edge to the target's. */
  path: string;
  labelX: number;
  labelY: number;
}

export interface Layout {
  nodes: PlacedNode[];
  edges: PlacedEdge[];
  width: number;
  height: number;
}

export function layoutProtocol(nodes: ProtocolNode[], edges: ProtocolEdge[]): Layout {
  // Collections and the member list start on the second row.
  const nextRow: Record<number, number> = { 0: 0, 1: 0, 2: 1, 3: 0, 4: 0 };
  const placed = nodes.map((node): PlacedNode => {
    const column = COLUMN[node.kind];
    const row = nextRow[column] ?? 0;
    nextRow[column] = row + 1;
    return { node, x: column * (NODE_W + GAP_X), y: row * (NODE_H + GAP_Y) };
  });
  const at = new Map(placed.map((p) => [p.node.id, p]));

  const placedEdges: PlacedEdge[] = [];
  for (const edge of edges) {
    const from = at.get(edge.from);
    const to = at.get(edge.to);
    if (!from || !to) continue;
    if (from.x === to.x) {
      // Same column: bottom of one to the top of the other.
      const x = from.x + NODE_W / 2;
      const y1 = from.y + NODE_H;
      placedEdges.push({ edge, path: `M ${x} ${y1} L ${x} ${to.y}`, labelX: x + 6, labelY: (y1 + to.y) / 2 + 4 });
      continue;
    }
    const x1 = from.x + NODE_W;
    const y1 = from.y + NODE_H / 2;
    const y2 = to.y + NODE_H / 2;
    const bend = (to.x - x1) / 2;
    placedEdges.push({ edge, path: `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${to.x - bend} ${y2}, ${to.x} ${y2}`, labelX: (x1 + to.x) / 2, labelY: (y1 + y2) / 2 - 6 });
  }

  return {
    nodes: placed,
    edges: placedEdges,
    width: Math.max(...placed.map((p) => p.x + NODE_W), NODE_W),
    height: Math.max(...placed.map((p) => p.y + NODE_H), NODE_H),
  };
}

export interface RawRow {
  path: string;
  value: string;
}

/** One row per leaf, keyed by its path (`items[0].subject.uri`). Empty objects and lists get a row too. */
export function flattenJson(value: JsonValue | undefined, path = ""): RawRow[] {
  if (value === undefined) return [];
  if (value === null || typeof value !== "object") return [{ path: path || "(value)", value: value === null ? "null" : String(value) }];
  if (Array.isArray(value)) {
    if (value.length === 0) return [{ path: path || "(value)", value: "[]" }];
    return value.flatMap((item, i) => flattenJson(item, `${path}[${i}]`));
  }
  const keys = Object.keys(value);
  if (keys.length === 0) return [{ path: path || "(value)", value: "{}" }];
  return keys.flatMap((key) => flattenJson(value[key], path ? `${path}.${key}` : key));
}
