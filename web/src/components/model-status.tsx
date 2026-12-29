"use client";

import { ModelBadge } from "@kanzo-tech/ai";
import { describeProblem } from "@/components/problem-view";
import { useExternalModel, useLoadModel, useModelLoad } from "@/lib/ai";
import { hostOf, Shared, type Use } from "@/components/ai-shared";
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
 * `remote`: the workspace's model is picked instead, in Ask's composer or the Assistant's — the use whose list it says. The same badge in the same place
 * then says *Leaves browser*, and its popover what is sent, to whom and the row limit (`Shared`, the
 * words Settings says in full): one badge for what there is to know about the picked model, whichever
 * it is. Nothing while the workspace has no model, which the picker then offers disabled.
 */
export function ModelStatus({ className, loading = true, remote }: { className?: string; loading?: boolean; remote?: Use }) {
  const load = useModelLoad();
  const retry = useLoadModel();
  const external = useExternalModel();
  if (remote)
    return external ? (
      <ModelBadge className={className} load={{ state: "remote", detail: <Shared host={hostOf(external.base_url)} rows={external.rows} use={remote} /> }} />
    ) : null;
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
