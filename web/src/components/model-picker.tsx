"use client";

import { TriangleAlertIcon } from "lucide-react";
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
  Button,
} from "@kanzo-tech/ui";
import { ModelSelector, type ModelOption } from "@kanzo-tech/ai";
import { useSession } from "@kanzo-tech/auth";
import { Link } from "@kanzo-tech/navigation/next";
import { useExternalModel } from "@/lib/ai";
import { hostOf } from "@/components/ai-shared";

/** Which model answers: the one in this browser, or the workspace's. */
export type PickedModel = "browser" | "workspace";

/**
 * The two models in `@kanzo-tech/ai`'s `ModelSelector`, for Ask and for the Assistant alike: the
 * browser's, private and the default, and the workspace's, which leaves the browser and is offered
 * only once an admin has set one (`DeeperNotice` says where). `browser` names the browser's model and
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

/**
 * While the workspace has no external model and a person picks it: where an admin sets one. What is
 * being written stays in the composer; `use` names who answers meanwhile.
 */
export function DeeperNotice({ use }: { use: string }) {
  const admin = useSession().can("admin");
  return (
    <Alert variant="warning">
      <TriangleAlertIcon />
      <AlertTitle>The workspace has no model yet</AlertTitle>
      <AlertDescription>
        {admin ? `Set it in Settings. Until then, ${use} answers in this browser.` : `An admin sets it in Settings. Until then, ${use} answers in this browser.`}
      </AlertDescription>
      {admin && (
        <AlertAction>
          <Button asChild size="sm" variant="outline">
            <Link href="/settings/ai">Open Settings</Link>
          </Button>
        </AlertAction>
      )}
    </Alert>
  );
}
