"use client";

import { CircleCheck, Cloud } from "lucide-react";
import { ModelBadge } from "@kanzo-tech/ai";
import { Badge, Tooltip, TooltipContent, TooltipTrigger } from "@kanzo-tech/ui";
import { describeProblem } from "@/components/problem-view";
import { useExternalModel, useLoadModel, useModelLoad } from "@/lib/ai";
import { coded } from "@/lib/errors";

/**
 * How the page's model stands, where a screen asks it: `@kanzo-tech/ai`'s `ModelBadge` over keasy's
 * load — preparing, with its progress (the first time on this device the download, after that the
 * load from the browser's cache), or failed, with why behind it in keasy's words and an uncoded
 * failure as `llm/failed`. Ready, there is nothing to open: the badge says so, and where the model
 * runs is a tooltip. A question asked meanwhile waits for it. The load itself is started by the
 * screen a person opened (`usePreloadModel`), not by this; the badge's retry starts it again.
 *
 * Whether the data leaves the browser is said on the badge itself, not only behind it (#210): with an
 * external model the badge is a warning, names the model, and its tooltip names the host the question
 * and the graph's context are sent to, through the server; with the page's own model it says the
 * question stays on this device. `data-zone` (`device` | `external`) is the same fact for a test.
 */
export function ModelStatus({ className }: { className?: string }) {
  const external = useExternalModel();
  const load = useModelLoad();
  const retry = useLoadModel();
  if (external) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Badge className={className} data-load="external" data-zone="external" pill tabIndex={0} variant="warning">
            <Cloud aria-hidden />
            External: {external.model}
          </Badge>
        </TooltipTrigger>
        <TooltipContent>
          Leaves this device: your question and the graph&apos;s context go to {hostOf(external.base_url)}, through
          this workspace&apos;s server.
        </TooltipContent>
      </Tooltip>
    );
  }
  if (load.state === "ready") {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Badge className={className} data-load="ready" data-zone="device" pill tabIndex={0} variant="success">
            <CircleCheck aria-hidden />
            Model ready
          </Badge>
        </TooltipTrigger>
        <TooltipContent>Runs on this device: nothing about a question leaves the browser.</TooltipContent>
      </Tooltip>
    );
  }
  return (
    <ModelBadge
      className={className}
      describe={describeProblem}
      load={load.state === "failed" ? { state: "failed", error: coded(load.error, "llm/failed") } : load}
      onRetry={retry}
    />
  );
}

/** The host a URL names, for a person to read; the URL itself when it is not one. */
function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
