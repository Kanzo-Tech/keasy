"use client";

import { ChevronDownIcon, CloudIcon, LockIcon, TriangleAlertIcon } from "lucide-react";
import type { UIMessage } from "ai";
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
  Button,
  Menu,
  MenuContent,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "@kanzo-tech/ui";
import { unbacked } from "@kanzo-tech/ai/data";
import { useSession } from "@kanzo-tech/auth";
import { Link } from "@kanzo-tech/navigation/next";
import { useExternalModel } from "@/lib/ai";

/** Which model answers: the one in this browser, or the workspace's. */
export type AskModel = "browser" | "workspace";

/**
 * **The model picker**, in Ask's composer, as Claude's and T3 Chat's sit under theirs: each model by
 * its name, what it is good for, and whether the question stays in this browser. Picking the
 * workspace's model is the deeper thinking — it writes its own queries, as many as the question
 * needs — so there is no second switch for reasoning. The browser's model is the default, and the
 * workspace's is offered only once an admin has set one (`DeeperNotice` says where).
 */
export function ModelPicker({ value, onValue, browser }: { value: AskModel; onValue: (value: AskModel) => void; browser: string }) {
  const external = useExternalModel();
  const label = value === "workspace" && external ? external.model : browser;
  return (
    <Menu positioning={{ placement: "top-start" }}>
      <MenuTrigger asChild>
        <Button aria-label="Model" size="sm" variant="outline">
          {value === "workspace" ? <CloudIcon aria-hidden /> : <LockIcon aria-hidden />}
          {label}
          <ChevronDownIcon aria-hidden />
        </Button>
      </MenuTrigger>
      <MenuContent className="w-80">
        <MenuRadioGroup heading="Model" onValueChange={(details) => onValue(details.value as AskModel)} value={value}>
          <MenuRadioItem value="browser">
            <Choice name={browser} privacy="Private: runs in this browser" use="Charts, counts and lookups in what is in view" />
          </MenuRadioItem>
          <MenuRadioItem value="workspace">
            <Choice
              name={external?.model ?? "Workspace model"}
              privacy={external ? `Leaves your browser, to ${new URL(external.base_url).host}` : "Not set up yet"}
              use="Explanations and relations across tables, over several queries"
            />
          </MenuRadioItem>
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}

function Choice({ name, use, privacy }: { name: string; use: string; privacy: string }) {
  return (
    <span className="flex flex-col gap-0.5 py-0.5">
      <span className="font-medium">{name}</span>
      <span className="text-muted-foreground text-xs">{use}</span>
      <span className="text-muted-foreground text-xs">{privacy}</span>
    </span>
  );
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
