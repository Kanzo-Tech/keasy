"use client";

import { ModelSelector, type ModelConnection } from "@kanzo-tech/ai";
import { Button, EmptyContent, EmptyDescription, EmptyHeader, EmptyIndicator, EmptyRoot, EmptyTitle } from "@kanzo-tech/ui";
import { Link, useRouter } from "@kanzo-tech/navigation/next";
import { useSession } from "@kanzo-tech/auth";
import { Sparkles } from "lucide-react";
import { modelId, pickModel, useOffered, usePicked } from "@/lib/ai";
import { WORKSPACE_SETTINGS } from "@/lib/settings";

/**
 * The workspace's models in `@kanzo-tech/ai`'s `ModelSelector`, for Ask and for the Assistant alike:
 * each under the connection an owner made and where a question goes — *Local* when keasy's server
 * found the endpoint on its own network, else the host it is sent to. What each use sends is said in
 * full in Settings › Models, where the connection is made, and the menu ends with the way there for
 * an owner, the one who can use it; a member is not offered a page that would turn them away.
 */
export function ModelPicker() {
  const { connections, mine } = useOffered();
  const picked = usePicked();
  const owner = useSession().can("owner");
  const router = useRouter();
  if (!picked) return null;
  const offered: ModelConnection[] = connections
    .filter((c) => c.models.length > 0)
    .map((c) => ({ id: c.id, name: mine.has(c.id) ? `${c.name} · your key` : c.name, local: c.local, to: c.to, models: c.models.map((m) => ({ id: modelId(c, m), name: m })) }));
  return (
    <ModelSelector
      connections={offered}
      onManage={owner ? () => router.push(`${WORKSPACE_SETTINGS}/models`) : undefined}
      onValueChange={pickModel}
      value={picked.id}
    />
  );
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
        <EmptyDescription>{what} needs a model. An owner connects one, local or a provider&apos;s, in Settings.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="flex-row justify-center">
        <Button asChild size="sm" variant="outline">
          <Link href={`${WORKSPACE_SETTINGS}/models`}>Open model settings</Link>
        </Button>
      </EmptyContent>
    </EmptyRoot>
  );
}
