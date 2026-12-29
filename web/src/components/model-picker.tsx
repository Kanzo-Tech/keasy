"use client";

import { ModelSelector, type ModelOption } from "@kanzo-tech/ai";
import { useExternalModel } from "@/lib/ai";
import { hostOf } from "@/components/ai-shared";

/** Which model answers: the one in this browser, or the workspace's. */
export type PickedModel = "browser" | "workspace";

/**
 * The two models in `@kanzo-tech/ai`'s `ModelSelector`, for Ask and for the Assistant alike: the
 * browser's, private and the default, and the workspace's, which leaves the browser and is offered
 * only once an admin has set one (its line says an admin sets it in Settings). `browser` names the browser's model and
 * says what it is for there; `deeper` what the workspace's adds, and `sends` what it is sent.
 *
 * Where a use's requests go is said on its line in the menu, which names the host, and once it is
 * picked by `ModelStatus` beside the picker — the badge the browser's model shows its load in, saying
 * *Leaves browser*, with the same words behind it (`Shared`).
 */
export function ModelPicker({
  value,
  onValue,
  browser,
  deeper,
  sends,
}: {
  value: PickedModel;
  onValue: (value: PickedModel) => void;
  browser: { name: string; description: string };
  deeper: string;
  /** What the workspace's model is sent, given the row limit an admin set. */
  sends: (rows: number) => string;
}) {
  const external = useExternalModel();
  const models: ModelOption[] = [
    { id: "browser", name: browser.name, description: browser.description, private: true },
    {
      id: "workspace",
      name: external?.model ?? "Workspace model",
      description: external
        ? `${deeper} Sent to ${hostOf(external.base_url)} through keasy's server: ${sends(external.rows)}.`
        : "An admin sets it in Settings.",
      private: false,
      disabled: !external,
    },
  ];
  return <ModelSelector models={models} onValueChange={(id) => onValue(id as PickedModel)} value={value} />;
}
