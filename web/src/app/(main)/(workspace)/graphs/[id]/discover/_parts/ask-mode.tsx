"use client";

import { CloudIcon, TriangleAlertIcon } from "lucide-react";
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
  Button,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@kanzo-tech/ui";
import { ModelSelector, type ModelOption } from "@kanzo-tech/ai";
import { useSession } from "@kanzo-tech/auth";
import { Link } from "@kanzo-tech/navigation/next";
import { useExternalModel } from "@/lib/ai";
import { hostOf, Shared } from "@/components/ai-shared";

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
 * While the workspace has no external model and a person picks it: where an admin sets one. The
 * question being written stays in the composer.
 */
export function DeeperNotice() {
  const admin = useSession().can("admin");
  return (
    <Alert variant="warning">
      <TriangleAlertIcon />
      <AlertTitle>The workspace has no model yet</AlertTitle>
      <AlertDescription>
        {admin ? "Set it in Settings. Until then, Ask answers in this browser." : "An admin sets it in Settings. Until then, Ask answers in this browser."}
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

/**
 * **Where a question to the workspace's model goes, said quietly beside it** — a line in the composer,
 * in the composer's own grey, for as long as that model is picked: *Sent to api.anthropic.com ·
 * What's shared*. Pressed — by pointer, keyboard or touch, which a hover card would not all take — it
 * opens what is sent, to whom and the row limit (`Shared`, the same words Settings says in full). Not
 * an alert: it is no warning but a fact of the pick, and the picker's cloud and its badge already
 * say the model is not the browser's. Nothing while the workspace has no model (`DeeperNotice` says that).
 */
export function SentTo() {
  const external = useExternalModel();
  if (!external) return null;
  const host = hostOf(external.base_url);
  return (
    <Popover modal={false}>
      <PopoverTrigger asChild>
        <Button className="h-auto px-1 py-0 font-normal text-muted-foreground text-xs" size="sm" variant="link">
          <CloudIcon aria-hidden className="size-3" />
          Sent to {host} · What&apos;s shared
        </Button>
      </PopoverTrigger>
      <PopoverContent className="max-w-sm p-4">
        <Shared host={host} rows={external.rows} />
      </PopoverContent>
    </Popover>
  );
}
