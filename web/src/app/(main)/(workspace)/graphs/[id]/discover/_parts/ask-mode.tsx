"use client";

import { CloudIcon, TriangleAlertIcon } from "lucide-react";
import type { UIMessage } from "ai";
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
  Button,
} from "@kanzo-tech/ui";
import { ModelSelector, type ModelOption } from "@kanzo-tech/ai";
import { unbacked } from "@kanzo-tech/ai/data";
import { useSession } from "@kanzo-tech/auth";
import { Link } from "@kanzo-tech/navigation/next";
import { useExternalModel } from "@/lib/ai";

/** Which model answers: the one in this browser, or the workspace's. */
export type AskModel = "browser" | "workspace";

/**
 * Ask's two models in `@kanzo-tech/ai`'s `ModelSelector`: the browser's, private and the default,
 * and the workspace's, which leaves the browser and is offered only once an admin has set one
 * (`DeeperNotice` says where). Picking the workspace's is the deeper thinking — it writes its own
 * queries, as many as the question needs — so there is no second switch for reasoning.
 */
export function ModelPicker({ value, onValue, browser }: { value: AskModel; onValue: (value: AskModel) => void; browser: string }) {
  const external = useExternalModel();
  const models: ModelOption[] = [
    { id: "browser", name: browser, description: "Fast answers and charts about what is in view.", private: true },
    {
      id: "workspace",
      name: external?.model ?? "Workspace model",
      description: external ? "Thinks deeper: explains and relates across tables." : "An admin sets it in Settings.",
      private: false,
      disabled: !external,
    },
  ];
  return <ModelSelector models={models} onValueChange={(id) => onValue(id as AskModel)} value={value} />;
}

/**
 * What picking the workspace's model means, above the composer: where the question goes, what goes with it, and who sends
 * it — or, while the workspace has no external model, where an admin sets one. The question being
 * written stays in the composer either way.
 */
export function DeeperNotice() {
  const external = useExternalModel();
  const admin = useSession().can("admin");
  if (!external)
    return (
      <Alert variant="warning">
        <TriangleAlertIcon />
        <AlertTitle>The workspace has no model yet</AlertTitle>
        <AlertDescription>
          {admin
            ? "Set it in Settings. Until then, Ask answers in this browser."
            : "An admin sets it in Settings. Until then, Ask answers in this browser."}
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
  return (
    <Alert variant="warning">
      <CloudIcon />
      <AlertTitle>This leaves your browser</AlertTitle>
      <AlertDescription>
        <p>
          Your question, the graph&apos;s tables with their commonest values, and up to 20 rows of each query go to{" "}
          <strong>{new URL(external.base_url).host}</strong> ({external.model}), through keasy&apos;s server.
        </p>
      </AlertDescription>
    </Alert>
  );
}

const textOf = (message: UIMessage) =>
  message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");

/**
 * Under each of the agent's answers: the figures it wrote that no query read (`unbacked`), or that
 * every one was read. The question it answers is the person's message before it.
 */
export function Backing({ message, messages }: { message: UIMessage; messages: readonly UIMessage[] }) {
  const at = messages.indexOf(message);
  const question = [...messages.slice(0, at)].reverse().find((m) => m.role === "user");
  const outputs = message.parts.flatMap((part) =>
    "output" in part && (part as { state?: string }).state === "output-available" ? [(part as { output: unknown }).output] : [],
  );
  const text = textOf(message);
  if (!text) return null;
  const loose = unbacked(text, question ? textOf(question) : "", outputs);
  if (loose.length === 0)
    return <p className="text-muted-foreground text-xs">Every figure above was read by one of its queries.</p>;
  return (
    <Alert variant="warning">
      <TriangleAlertIcon />
      <AlertTitle>No query read {loose.map((n: string) => `«${n}»`).join(", ")}</AlertTitle>
      <AlertDescription>Check it against the rows its queries read, above.</AlertDescription>
    </Alert>
  );
}
