import { useEffect, useMemo, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { getRecipeProtocol } from "#/lib/api";
import { Alert, AlertDescription, AlertTitle } from "#/components/ui/alert";
import { Spinner } from "#/components/ui/spinner";
import { cn } from "#/lib/utils";
import { CopyButton } from "./CopyButton";
import { RecipePanelShell } from "./RecipePanelShell";
import { NODE_H, NODE_W, flattenJson, layoutProtocol } from "./protocol-layout";
import type { JsonValue, ProtocolNode, ProtocolNodeState, RecipeProtocolPayload } from "./protocol-types";

/**
 * The "Recipe Protocol" TanStack Devtools panel: the recipe on screen as the
 * atproto records it is made of. A diagram on top, the picked record's raw
 * data in a table below.
 *
 * Dev-only twice over, like the Enrichment panel: `plugin.tsx` mounts it only
 * in dev, and the server fn re-checks `NODE_ENV`.
 */
export function RecipeProtocolPanel({ theme }: { theme: "light" | "dark" }) {
  return <RecipePanelShell theme={theme}>{(recipeId) => <ProtocolBody recipeId={recipeId} />}</RecipePanelShell>;
}

type FetchState = { recipeId: string; kind: "error"; message: string } | { recipeId: string; kind: "ready"; data: RecipeProtocolPayload };

function ProtocolBody({ recipeId }: { recipeId: string }) {
  // "Loading" is derived: `state` holds the last finished fetch, and one for
  // another recipe simply does not match.
  const [state, setState] = useState<FetchState | null>(null);

  useEffect(() => {
    let cancelled = false;
    getRecipeProtocol(recipeId)
      .then((data) => {
        if (!cancelled) setState({ recipeId, kind: "ready", data });
      })
      .catch((error: unknown) => {
        if (!cancelled) setState({ recipeId, kind: "error", message: error instanceof Error ? error.message : "Failed to load the recipe's records." });
      });
    return () => {
      cancelled = true;
    };
  }, [recipeId]);

  const current = state?.recipeId === recipeId ? state : null;

  if (current === null) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Spinner />
        Loading…
      </div>
    );
  }

  if (current.kind === "error") {
    return (
      <Alert variant="destructive">
        <AlertTriangle aria-hidden="true" />
        <AlertTitle>Couldn't load the recipe's records</AlertTitle>
        <AlertDescription>{current.message}</AlertDescription>
      </Alert>
    );
  }

  if (!current.data.found) {
    return (
      <p className="m-0 text-sm text-muted-foreground">
        Recipe <code className="font-mono">{recipeId}</code> is not in this household's box.
      </p>
    );
  }

  return <ProtocolView data={current.data} />;
}

const STATE_LABEL: Record<ProtocolNodeState, string> = { present: "On the network", pending: "Write owed", absent: "No record", error: "Read failed" };

/** A public record is never "owed" by Buttery: pending there means the sweep has not seen it. */
function stateLabel(node: ProtocolNode): string {
  return node.kind === "public-recipe" && node.state === "pending" ? "Not indexed yet" : STATE_LABEL[node.state];
}

function ProtocolView({ data }: { data: RecipeProtocolPayload }) {
  const layout = useMemo(() => layoutProtocol(data.nodes, data.edges), [data]);
  // The record that attaches the recipe to the household is the one to start on.
  const [pickedId, setPickedId] = useState("saved-recipe");
  const picked = data.nodes.find((node) => node.id === pickedId) ?? data.nodes[0];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="m-0 text-sm font-semibold">Records behind this recipe</h2>
        <CopyButton value={data} label="full payload" />
      </div>

      <div className="overflow-x-auto rounded-md border-2 border-border bg-card p-3">
        <div className="relative" style={{ width: layout.width, height: layout.height }}>
          <svg className="absolute inset-0 text-muted-foreground" width={layout.width} height={layout.height} aria-hidden="true">
            <defs>
              <marker id="protocol-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
                <path d="M 0 0 L 8 4 L 0 8 z" fill="currentColor" />
              </marker>
            </defs>
            {layout.edges.map(({ edge, path, labelX, labelY }) => (
              <g key={`${edge.from}>${edge.to}`}>
                <path d={path} fill="none" stroke="currentColor" strokeWidth={1.5} strokeDasharray={edge.missing ? "5 4" : undefined} markerEnd="url(#protocol-arrow)" />
                <text x={labelX} y={labelY} textAnchor={path.includes("C") ? "middle" : "start"} fill="currentColor" className="font-mono text-[0.625rem]">
                  {edge.label}
                </text>
              </g>
            ))}
          </svg>
          {layout.nodes.map(({ node, x, y }) => (
            <NodeCard key={node.id} node={node} x={x} y={y} picked={node.id === picked?.id} onPick={() => setPickedId(node.id)} />
          ))}
        </div>
      </div>

      <ul className="m-0 list-none p-0 text-xs text-muted-foreground">
        {data.edges.map((edge) => (
          // The diagram's lines, as text, for anyone who cannot see them.
          <li key={`${edge.from}>${edge.to}`} className="sr-only">
            {nameOf(data, edge.from)} {edge.label} {nameOf(data, edge.to)}
            {edge.missing ? " (missing)" : ""}
          </li>
        ))}
      </ul>

      {data.warnings.length > 0 && (
        <Alert>
          <AlertTriangle aria-hidden="true" />
          <AlertTitle>Read with care</AlertTitle>
          <AlertDescription>{data.warnings.join(" ")}</AlertDescription>
        </Alert>
      )}

      {picked && <NodeDetail node={picked} />}
    </div>
  );
}

function nameOf(data: RecipeProtocolPayload, id: string): string {
  const node = data.nodes.find((n) => n.id === id);
  return node ? `${node.type} "${node.name}"` : id;
}

function NodeCard({ node, x, y, picked, onPick }: { node: ProtocolNode; x: number; y: number; picked: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      onClick={onPick}
      aria-pressed={picked}
      style={{ left: x, top: y, width: NODE_W, height: NODE_H }}
      className={cn(
        "absolute flex flex-col justify-between gap-0.5 rounded-md border-2 bg-background px-2 py-1.5 text-left text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        // Absent records are dashed, so state never rests on colour alone.
        node.state === "absent" ? "border-dashed border-border" : "border-border",
        node.state === "error" && "border-destructive",
        picked && "border-primary bg-accent text-accent-foreground",
      )}
    >
      <span className="truncate font-mono text-[0.625rem] text-muted-foreground">{node.type}</span>
      <span className="truncate text-xs font-semibold">{node.name}</span>
      <span className="truncate font-mono text-[0.625rem] text-muted-foreground">{node.did ?? "no DID"}</span>
      <span className="truncate text-[0.625rem] font-semibold">
        {stateLabel(node)} · {node.where}
      </span>
    </button>
  );
}

function NodeDetail({ node }: { node: ProtocolNode }) {
  return (
    <section aria-label={`${node.type} details`} className="flex flex-col gap-2">
      <div>
        <h3 className="m-0 text-sm font-semibold">
          <span className="font-mono">{node.type}</span> — {node.name}
        </h3>
        <p className="m-0 text-xs text-muted-foreground">
          {stateLabel(node)}. {node.stateNote}
        </p>
        {node.address && <p className="m-0 font-mono text-[0.6875rem] break-all text-muted-foreground">{node.address}</p>}
      </div>
      <RawTable title="Record" empty={node.recordError ?? "No record to show."} value={node.record} />
      <RawTable title="Postgres index" empty="Buttery keeps no row for this." value={node.index} />
    </section>
  );
}

function RawTable({ title, value, empty }: { title: string; value: JsonValue | null; empty: string }) {
  const rows = useMemo(() => (value === null ? [] : flattenJson(value)), [value]);
  return (
    <div className="rounded-md border-2 border-border bg-card">
      <div className="flex items-center justify-between gap-2 px-2 py-1.5">
        <h4 className="m-0 text-xs font-semibold">{title}</h4>
        {value !== null && <CopyButton value={value} label={title} />}
      </div>
      {rows.length === 0 ? (
        <p className="m-0 border-t-2 border-border/60 px-2 py-1.5 text-xs text-muted-foreground">{empty}</p>
      ) : (
        <div className="max-h-96 overflow-auto border-t-2 border-border/60">
          <table className="w-full border-collapse font-mono text-[0.6875rem] leading-snug">
            <thead className="sr-only">
              <tr>
                <th scope="col">Field</th>
                <th scope="col">Value</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.path} className="border-b border-border/40 last:border-b-0">
                  <th scope="row" className="w-2/5 px-2 py-1 text-left align-top font-normal break-all text-muted-foreground">
                    {row.path}
                  </th>
                  <td className="px-2 py-1 align-top break-all whitespace-pre-wrap text-foreground">{row.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
