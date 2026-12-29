"use client";

import { ModelSelector, type ModelOption } from "@kanzo-tech/ai";
import { useExternalModel } from "@/lib/ai";
import { hostOf } from "@/components/ai-shared";

/** Which model answers: the one in this browser, or the workspace's. */
export type AskModel = "browser" | "workspace";

/**
 * Ask's two models in `@kanzo-tech/ai`'s `ModelSelector`: the browser's, private and the default,
 * and the workspace's, which leaves the browser and is offered only once an admin has set one
 * (its line says an admin sets it in Settings). Picking the workspace's is the deeper thinking — it writes its own
 * queries, as many as the question needs — so there is no second switch for reasoning.
 *
 * Where its questions go is said on its line in the menu, which names the host and the row limit an
 * admin set, and once it is picked by `ModelStatus` beside the picker — the badge the browser's model
 * shows its load in, saying *Leaves browser*, with the same words behind it.
 */
export function ModelPicker({ value, onValue, browser }: { value: AskModel; onValue: (value: AskModel) => void; browser: string }) {
  const external = useExternalModel();
  const models: ModelOption[] = [
    { id: "browser", name: browser, description: "Fast answers and charts about what is in view.", private: true },
    {
      id: "workspace",
      name: external?.model ?? "Workspace model",
      description: external
        ? `Thinks deeper: explains and relates across tables. Sent to ${hostOf(external.base_url)} through keasy's server: your question, the tables with their commonest values, and up to ${external.rows} rows of each query.`
        : "An admin sets it in Settings.",
      private: false,
      disabled: !external,
    },
  ];
  return <ModelSelector models={models} onValueChange={(id) => onValue(id as AskModel)} value={value} />;
}
