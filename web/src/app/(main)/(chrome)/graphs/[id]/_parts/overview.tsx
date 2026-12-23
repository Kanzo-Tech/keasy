"use client";

import { FormatNumber, StatDescription, StatLabel, StatRoot, StatValue } from "@kanzo-tech/ui";
import type { Schemas } from "@/lib/api/client";
import { GraphProvider, useAttachedGraph } from "@/lib/fossil/graph";
import { formatGraphDuration } from "@/lib/ui/format";

/**
 * What a completed graph holds, as the graph itself says it — opened with a read credential vended
 * for the graph, and read off the `Graph` the page's other parts read (`useAttachedGraph`), so keasy
 * asks the catalogue no question of its own. Suspends while it opens; keasy keeps no copy of it.
 */
export function Overview({ graph }: { graph: Schemas["Graph"] }) {
  return (
    <GraphProvider graphId={graph.id}>
      <Holds graph={graph} />
    </GraphProvider>
  );
}

const sum = (types: readonly { count: number }[]) => types.reduce((n, t) => n + t.count, 0);

function Holds({ graph }: { graph: Schemas["Graph"] }) {
  const { graph: attached } = useAttachedGraph();
  const vertices = attached.vertexTypes;
  const edges = attached.edgeTypes;
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <Stat label="Vertices" names={vertices.map((t) => t.type)} value={sum(vertices)} />
      <Stat label="Edges" names={[...new Set(edges.map((e) => e.edgeType))]} value={sum(edges)} />
      <StatRoot>
        <StatLabel>Run took</StatLabel>
        <StatValue>{formatGraphDuration(graph) || "—"}</StatValue>
      </StatRoot>
    </div>
  );
}

/** The three figures before the graph has opened: their labels, and a skeleton where each value goes. */
export function OverviewLoading() {
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {LABELS.map((label) => (
        <StatRoot key={label}>
          <StatLabel>{label}</StatLabel>
          <StatValue loading />
        </StatRoot>
      ))}
    </div>
  );
}

const LABELS = ["Vertices", "Edges", "Run took"];

/** A count and, under it, the types it adds up. */
function Stat({ label, value, names }: { label: string; value: number; names: string[] }) {
  return (
    <StatRoot>
      <StatLabel>{label}</StatLabel>
      <StatValue>
        <FormatNumber value={value} />
      </StatValue>
      <StatDescription className="truncate" title={names.join(", ")}>
        {names.join(" · ") || "—"}
      </StatDescription>
    </StatRoot>
  );
}
