"use client";

import { askAgent } from "@kanzo-tech/ai/data";
import { useMosaic } from "@kanzo-tech/mosaic/react";
import { useSuspenseQuery } from "@tanstack/react-query";
import type { LanguageModel } from "ai";
import { useAiSettings } from "@/lib/ai";
import { graphKey, useAttachedGraph } from "./graph";

/**
 * Ask's agent over the graph in scope, on `model`, one of the workspace's through the relay: it looks
 * values up, writes its own queries over the graph's tables and shows charts, and answers in words.
 * Made once per graph and model; it reads the graph's commonest values first, for its instructions.
 * The model reads as many rows of each query as the admin allows, whichever it is. The scope's
 * selection is what the agent's `select` publishes to: the things an answer names, selected in the
 * graph.
 */
export function useGraphAgent(model: LanguageModel) {
  const { name: catalog, engine, graph } = useAttachedGraph();
  const { selection } = useMosaic();
  const { rows } = useAiSettings();
  return useSuspenseQuery({
    queryKey: [...graphKey(catalog), "agent", (model as { modelId?: string }).modelId ?? "", rows],
    queryFn: ({ signal }) => askAgent({ model, graph, engine, rows, selection }, signal),
    staleTime: Infinity,
  }).data;
}
