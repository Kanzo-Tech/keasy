"use client";

import { BrainIcon, CloudIcon, TriangleAlertIcon } from "lucide-react";
import type { UIMessage } from "ai";
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
  Button,
  Toggle,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@kanzo-tech/ui";
import { unbacked } from "@kanzo-tech/ai/data";
import { useSession } from "@kanzo-tech/auth";
import { Link } from "@kanzo-tech/navigation/next";
import { useExternalModel } from "@/lib/ai";

/**
 * *Deeper*, in Ask's composer: off, Ask answers on the model in this browser and nothing leaves it;
 * on, the workspace's model writes its own queries, as many as the question needs, and the question
 * leaves the browser. One optional control, as Claude's *Extended thinking* toggle sits under its
 * composer: a bigger model is the deeper thinking, so there is no second switch for it.
 */
export function DeeperToggle({ deeper, onDeeper }: { deeper: boolean; onDeeper: (deeper: boolean) => void }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Toggle aria-label="Deeper" onPressedChange={onDeeper} pressed={deeper} size="sm" variant="outline">
          <BrainIcon aria-hidden className="size-4" />
          Deeper
        </Toggle>
      </TooltipTrigger>
      <TooltipContent>
        {deeper
          ? "On: the workspace's model analyses across several queries. Your question leaves the browser."
          : "Off: answered in this browser. Turn on for explanations and relations across tables, on the workspace's model."}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * What *Deeper* means, above the composer: where the question goes, what goes with it, and who sends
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
        <AlertTitle>Deeper needs the workspace&apos;s model</AlertTitle>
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
