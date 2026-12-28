"use client";

import { ModelBadge } from "@kanzo-tech/ai";
import { describeProblem } from "@/components/problem-view";
import { useLoadModel, useModelLoad } from "@/lib/ai";
import { coded } from "@/lib/errors";

/**
 * How the page's model stands, where a screen asks it: `@kanzo-tech/ai`'s `ModelBadge` over keasy's
 * load — preparing, with its progress (the first time on this device the download, after that the
 * load from the browser's cache), or failed, with why behind it in keasy's words and an uncoded
 * failure as `llm/failed`. Ready on this device it says nothing: all is well, and a badge for it is
 * noise. A question asked meanwhile waits for it. Where nothing waits on the model until a question
 * is typed, which says so in place, `loading={false}` leaves out its progress too, so only trouble shows. The load itself is started by the
 * screen a person opened (`usePreloadModel`), not by this; the badge's retry starts it again.
 *
 * It is only ever the browser's model: the workspace's is picked in Ask's composer, whose picker says
 * that the question leaves the browser and to where (#210), on the item and above the composer.
 */
export function ModelStatus({ className, loading = true }: { className?: string; loading?: boolean }) {
  const load = useModelLoad();
  const retry = useLoadModel();
  if (load.state === "ready" || (!loading && load.state !== "failed")) return null;
  return (
    <ModelBadge
      className={className}
      describe={describeProblem}
      load={load.state === "failed" ? { state: "failed", error: coded(load.error, "llm/failed") } : load}
      onRetry={retry}
    />
  );
}
