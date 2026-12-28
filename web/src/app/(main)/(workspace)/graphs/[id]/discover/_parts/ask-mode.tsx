"use client";

import { ChevronDownIcon, CloudIcon, LockIcon, TriangleAlertIcon } from "lucide-react";
import type React from "react";
import type { UIMessage } from "ai";
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
  Badge,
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
        <Button aria-label="Model" size="sm" variant="ghost">
          {value === "workspace" ? <CloudIcon aria-hidden /> : <LockIcon aria-hidden />}
          {label}
          <ChevronDownIcon aria-hidden className="text-muted-foreground" />
        </Button>
      </MenuTrigger>
      <MenuContent className="w-80">
        <MenuRadioGroup onValueChange={(details) => onValue(details.value as AskModel)} value={value}>
          <MenuRadioItem value="browser">
            <Choice icon={<LockIcon aria-hidden />} name={browser} summary="Fast answers and charts about what is in view." where="private" />
          </MenuRadioItem>
          <MenuRadioItem disabled={!external} value="workspace">
            <Choice
              icon={<CloudIcon aria-hidden />}
              name={external?.model ?? "Workspace model"}
              summary={external ? "Thinks deeper: explains and relates across tables." : "An admin sets it in Settings."}
              where="leaves"
            />
          </MenuRadioItem>
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}

/** One model in the picker: its glyph, its name and where the question goes, and one line on what it is for. */
function Choice({ icon, name, summary, where }: { icon: React.ReactNode; name: string; summary: string; where: "private" | "leaves" }) {
  return (
    <span className="flex items-start gap-3 py-1">
      <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md border bg-muted text-muted-foreground [&_svg]:size-4">
        {icon}
      </span>
      <span className="flex min-w-0 flex-col gap-1">
        <span className="flex items-center gap-2">
          <span className="truncate font-medium">{name}</span>
          {where === "private" ? (
            <Badge pill variant="success">
              Private
            </Badge>
          ) : (
            <Badge pill variant="warning">
              Leaves browser
            </Badge>
          )}
        </span>
        <span className="text-muted-foreground text-xs">{summary}</span>
      </span>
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
