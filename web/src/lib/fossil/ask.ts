"use client";

import { askAgent } from "@kanzo-tech/ai/data";
import { useSuspenseQuery } from "@tanstack/react-query";
import type { LanguageModel } from "ai";
import { useExternalModel } from "@/lib/ai";
import { graphKey, useAttachedGraph } from "./graph";

/**
 * Ask's agent over the graph in scope, on `model` — the browser's or the workspace's, the same agent
 * either way: it looks values up, writes its own queries over the graph's tables and shows charts,
 * and answers in words. Made once per graph and model; it reads the graph's commonest values first,
 * for its instructions. `remote`: the model leaves the browser, so it reads only as many rows of each
 * query as the admin allows; the browser's reads `askAgent`'s default.
 */
export function useGraphAgent(model: LanguageModel, remote: boolean) {
  const { name: catalog, engine, graph } = useAttachedGraph();
  const limit = useExternalModel()?.rows;
  const rows = remote ? limit : undefined;
  return useSuspenseQuery({
    queryKey: [...graphKey(catalog), "agent", remote ? ((model as { modelId?: string }).modelId ?? "") : "browser", rows],
    queryFn: ({ signal }) => askAgent({ model, graph, engine, rows }, signal),
    staleTime: Infinity,
  }).data;
}
