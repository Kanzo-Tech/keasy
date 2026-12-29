"use client";

import { ModelSelector, type ModelOption } from "@kanzo-tech/ai";
import { Button, EmptyContent, EmptyDescription, EmptyHeader, EmptyIndicator, EmptyRoot, EmptyTitle } from "@kanzo-tech/ui";
import { Link } from "@kanzo-tech/navigation/next";
import { Sparkles } from "lucide-react";
import { useExternalModel } from "@/lib/ai";
import { hostOf } from "@/components/ai-shared";

/**
 * The workspace's model in `@kanzo-tech/ai`'s `ModelSelector`, for Ask and for the Assistant alike:
 * the one an admin connected, its line naming the host it is sent to, through keasy's server, and
 * what. `description` says what it does there, and `sends` what it is sent given the row limit an
 * admin set. One model, until kanzo-ui's selector offers the connected ones by where each runs.
 */
export function ModelPicker({ description, sends }: { description: string; sends: (rows: number) => string }) {
  const external = useExternalModel();
  if (!external) return null;
  const models: ModelOption[] = [
    { id: "workspace", name: external.model, description: `${description} Sent to ${hostOf(external.base_url)} through keasy's server: ${sends(external.rows)}.`, private: false },
  ];
  return <ModelSelector models={models} onValueChange={() => undefined} value="workspace" />;
}

/** A workspace with no model connected: what Ask and the Assistant say in place of a conversation. */
export function NoModel({ what }: { what: string }) {
  return (
    <EmptyRoot>
      <EmptyHeader>
        <EmptyIndicator variant="icon">
          <Sparkles />
        </EmptyIndicator>
        <EmptyTitle asChild>
          <h2>No model is connected</h2>
        </EmptyTitle>
        <EmptyDescription>{what} needs a model. An admin connects one, local or a provider&apos;s, in Settings.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="flex-row justify-center">
        <Button asChild size="sm" variant="outline">
          <Link href="/settings/ai">Open AI settings</Link>
        </Button>
      </EmptyContent>
    </EmptyRoot>
  );
}
