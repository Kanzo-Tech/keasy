import "client-only";

import { formats, open, type FossilProgram } from "@fossil-lang/wasm";

import { queryClient } from "@/lib/api/query-client";

import { host } from "./host";
import { programKey, type Program } from "./program";

/** The key the graph's program is open under: every `Diagnostic.uri` about it. */
export const GRAPH_URI = "graph.fossil";

/**
 * The graph's program, open once per tab and per set of documents kept beside it: every editor of
 * the tab shares it, and a draft that keeps other documents (the assistant's types) opens its own,
 * because fossil reads a document once, at open. A failed open is not kept — a query that failed
 * is fetched again — so one transient failure does not last the tab.
 */
export function graphProgram(documents: Program["documents"] = {}): Promise<FossilProgram> {
  return queryClient.fetchQuery({
    queryKey: ["fossil", "program", programKey({ script: "", documents })],
    queryFn: () => open(GRAPH_URI, { host, documents }),
    staleTime: Infinity,
    gcTime: Infinity,
  });
}

/** Compiled into the module, so they never go stale. */
export const formatsQuery = {
  queryKey: ["fossil", "formats"],
  queryFn: ({ signal }: { signal: AbortSignal }) => formats({ signal }),
  staleTime: Infinity,
} as const;
