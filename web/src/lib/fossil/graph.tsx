"use client";

import { createContext, use, type ReactNode } from "react";
import { queryOptions, useSuspenseQuery } from "@tanstack/react-query";
import { engine, type Engine } from "@kanzo-tech/mosaic/engine";
import type { TableExpr } from "@kanzo-tech/mosaic";
import type { Graph } from "@kanzo-tech/graphar";
import { rdf, type Rdf } from "@kanzo-tech/graphar/rdf";
import { verticesOf } from "@kanzo-tech/graph";
import { MosaicProvider } from "@kanzo-tech/mosaic/react";
import { settled } from "@/lib/api/settled";
import { toastError } from "@/lib/errors";
import { attachJob } from "@/lib/fossil/attach";
import { graphKey, RELEASE_FAILED } from "@/lib/fossil/graph-cache";
import { host } from "@/lib/fossil/host";

/** Everything read off a graph is read once, and dropped with the page. */
export const ONCE = { staleTime: Infinity, gcTime: 0, retry: false } as const;

export { graphKey };

/**
 * How long a graph stays attached once nothing observes it: TanStack Query's own default. Long
 * enough that whatever its last page left queued on the engine has run, and that a page opened again
 * soon reuses it; short enough that a graph nobody reads gives its memory back.
 */
export const GRAPH_GC_MS = 5 * 60_000;

/**
 * A graph attached under {@link AttachedGraph.name} to the page's one engine: a graph's output,
 * graphar's `attach` over the credential {@link host} vends for it (`lib/fossil/attach.ts`). SQL names it
 * `"<name>"."<Type>"`; its `Graph` describes its types, edges and properties, and every read of it
 * is SQL the engine runs. What it means as RDF is `rdf(graph)` (`rdfQuery`). Everything read off a
 * graph is keyed and named by `name`.
 */
export interface AttachedGraph {
  /** What SQL calls it, and what its cached reads are keyed under ({@link graphKey}). */
  name: string;
  /** graphar's `Graph`, the one every part of the page takes. */
  graph: Graph;
  /** The page's one engine, the graph attached to it: what the charts, the graph and the Ask agent read through. */
  engine: Engine;
}

/**
 * The attach, cached under {@link graphKey}: every reader of one graph shares one attachment, and
 * it lives the way any cached read does. Each page that reads the graph observes this query; when
 * the last one goes, the cache waits {@link GRAPH_GC_MS} and removes the entry, and its removal is
 * what detaches it (`releaseGraphs`, registered beside the app's query client). A page that unmounts does
 * not detach anything itself: Mosaic still runs what it queued on the way out — the re-queries a
 * withdrawn filter asks for, the pre-aggregator's tables — and those must find the graph attached.
 *
 * While a page's children suspend on their own reads, React commits nothing of it, so nothing
 * observes the graph then either and the timer runs. A short `gcTime` is only floored at 1 s by
 * useSuspenseQuery (`ensureSuspenseTimers`), and a graph whose first draw took longer, as LDBC SNB's
 * 327.6K vertices do on a CI runner, would be collected and detached under its own readers. Minutes
 * are not that floor: a page whose first draw has not committed in five has failed already.
 */
export function graphQuery(graphId: string) {
  return graphOf(graphId, async (attachedTo, signal) => typed(await attachJob(graphId, { engine: attachedTo, host, signal }), signal));
}

/**
 * The graph with what its mapping says of each property's datatype (`rdf(graph)`'s types and
 * tables), so a year declared `xsd:gYear` is a time to `@kanzo-tech/graph`: graphar gives it as the
 * year's number, the Timeline offers it and brushes it (`isYear`). The same graph otherwise, its
 * methods and all: a graph with no mapping, or one that does not read, is given as it is — the page
 * draws without the datatypes rather than not at all.
 *
 * The reading is kept beside the typed graph (`readings`), because its tables are the reading's and
 * not the graph's: `rdf()` of the typed graph would read a year's number where its triple holds its
 * lexical form (`0999`), so `rdfQuery` answers the reading made of the graph as attached.
 */
async function typed(graph: Graph, signal: AbortSignal): Promise<Graph> {
  const read = await rdf(graph, { signal }).catch(() => null);
  if (!read) return graph;
  const given = { ...graph, vertexTypes: read.vertexTypes, edgeTypes: read.edgeTypes };
  readings.set(given, read);
  return given;
}

const readings = new WeakMap<Graph, Rdf>();

/**
 * {@link graphQuery}'s options, for any graph: cached under `name`, attached by `attachTo` on the
 * page's engine, and given back as every graph is (`releaseGraphs`).
 */
export function graphOf(name: string, attachTo: (engine: Engine, signal: AbortSignal) => Promise<Graph>) {
  return queryOptions({
    queryKey: graphKey(name),
    queryFn: async ({ signal }): Promise<AttachedGraph> => {
      const attachedTo = await engine({ signal });
      const graph = await attachTo(attachedTo, signal);
      // The cache gave up on this attach while it was out — the entry removed, reset, or its last
      // reader gone — and drops what it resolves to, so no `removed` event will ever carry it.
      // `attach` rejects on an abort only when a step fails, so one that ran to the end lands here:
      // it is given back now, or nothing ever would.
      // Nothing waits on this query any more, so a detach that fails is said here, by the failure path.
      if (signal.aborted) {
        await graph.detach().catch((err: unknown) => toastError(err, RELEASE_FAILED));
        signal.throwIfAborted();
      }
      return { name, graph, engine: attachedTo };
    },
    ...ONCE,
    gcTime: GRAPH_GC_MS,
  });
}

const GraphContext = createContext<AttachedGraph | null>(null);

/**
 * A chart, stat or filter whose query failed draws the failure in its own frame; what was thrown
 * is said once more, by its code, through the toast path every failed action takes.
 */
function chartFailed(error: unknown) {
  toastError(error, "A chart could not be drawn");
}

/**
 * `graphId`'s graph to everything under it, opened here: suspends while it attaches, and throws to
 * the nearest boundary if it cannot. Its observer of {@link graphQuery} is what keeps the graph
 * attached while the page is on screen, so every page that reads a graph's output reads it through
 * this.
 */
export function GraphProvider({ graphId, onFailure, children }: { graphId: string; onFailure?: (error: unknown) => void; children: ReactNode }) {
  const graph = settled(useSuspenseQuery(graphQuery(graphId)));
  return <GraphScope graph={graph} onFailure={onFailure}>{children}</GraphScope>;
}

/**
 * The graph as RDF (`@kanzo-tech/graphar/rdf`): its types and properties with what the mapping the
 * writer saved beside it says of them, and `match`, its triples as SQL. `null` for a graph whose
 * document names no mapping. Read when something asks — the rules — and not before.
 */
export function rdfQuery(graph: AttachedGraph) {
  return queryOptions({
    queryKey: [...graphKey(graph.name), "rdf"],
    queryFn: ({ signal }) => readings.get(graph.graph) ?? rdf(graph.graph, { signal }),
    ...ONCE,
  });
}

/**
 * An attached graph to everything under it — a graph's, or a preview's — and its engine, `Graph` and
 * crossfilter to the page's one `MosaicProvider`, which the charts, Ask and `GraphRoot` all read.
 * `crossfilter={false}` where nothing on the page follows a filter: a preview's answers. `onFailure`
 * is every client's, the graph's included; a page with no failure of its own to show toasts it.
 */
export function GraphScope({ graph, crossfilter, onFailure = chartFailed, children }: {
  graph: AttachedGraph;
  crossfilter?: boolean;
  onFailure?: (error: unknown) => void;
  children: ReactNode;
}) {
  return (
    <GraphContext value={graph}>
      <MosaicProvider crossfilter={crossfilter} engine={graph.engine} graph={graph.graph} onFailure={onFailure}>
        {children}
      </MosaicProvider>
    </GraphContext>
  );
}

export function useAttachedGraph(): AttachedGraph {
  const graph = use(GraphContext);
  if (!graph) throw new Error("useAttachedGraph must be used within GraphProvider");
  return graph;
}

/** The global id the graph view reads every vertex by, `@kanzo-tech/graph`'s, the same in every vertex type. */
export const GRAPH_KEY = "dense_id";

/**
 * Every vertex of the graph as one relation (`@kanzo-tech/graph`'s `verticesOf`): its global id,
 * {@link GRAPH_KEY}, and every property the types share — `subject`, the IRI, among them. It is what a
 * selection on the graph filters whatever the type, so it is the relation a panel scopes by: the
 * Ask panel's subset count, and the rules' focus nodes read back as vertices.
 */
export function useVertices(): TableExpr {
  return verticesOf(useAttachedGraph().graph).table;
}
