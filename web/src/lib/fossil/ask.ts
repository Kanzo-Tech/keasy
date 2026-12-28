"use client";

import { useMemo } from "react";
import { useMosaic } from "@kanzo-tech/mosaic/react";
import { askAgent, useAskChat } from "@kanzo-tech/ai/data";
import { useSuspenseQuery } from "@tanstack/react-query";
import type { LanguageModel } from "ai";
import { useExternalModel, useModel } from "@/lib/ai";
import { graphKey, useAttachedGraph } from "./graph";

/**
 * Ask over the graph in scope (`GraphScope`): Discover's panel over a graph, and the assistant's
 * chat over its preview. `chat` is `useAskChat` on the page's model and engine under the scope's
 * selection, offered the graph alone — its types and properties, and what each holds, are graphar's
 * `Graph`'s. Each `data-answer` part is drawn as an `AnswerCard` over `over.graph`, and `over` is what
 * `AskChips` reads.
 */
export function useGraphAsk() {
  const { selection } = useMosaic();
  const { engine, graph } = useAttachedGraph();
  const model = useModel();
  const chat = useAskChat({ model, engine, graph, selection });
  const over = useMemo(() => ({ graph, engine }), [graph, engine]);
  return { chat, over };
}

/**
 * Ask's agent over the graph in scope, on `model` — the workspace's, when a person turns on *Deeper*:
 * it writes its own queries over the graph's tables, as many as the question needs, and answers in
 * words. Made once per graph and model; it reads the graph's commonest values first, for its
 * instructions.
 */
export function useGraphAgent(model: LanguageModel) {
  const { name: catalog, engine, graph } = useAttachedGraph();
  // As many rows of each query as the model reads: the admin's limit, said under the composer too.
  const rows = useExternalModel()?.rows;
  return useSuspenseQuery({
    queryKey: [...graphKey(catalog), "agent", (model as { modelId?: string }).modelId ?? "", rows],
    queryFn: () => askAgent({ model, graph, engine, rows }),
    staleTime: Infinity,
  }).data;
}
