"use client";

import { use, useEffect, useRef } from "react";
import { useRouter } from "@kanzo-tech/navigation/next";
import { isRunning, runProblem } from "@/lib/graphs";
import { lower, WORDS } from "@/lib/vocabulary";
import { ProblemView } from "@/components/problem-view";
import { Summary, SummaryCopy } from "@/components/summary";
import { Boundary, Loading } from "@/components/boundary";
import { Overview, OverviewLoading } from "./_parts/overview";
import { takeRun } from "./_parts/use-browser-graph-runner";
import { useGraph } from "./_parts/use-graph";

/**
 * The graph's one page: why its last run failed, if it did, and what its output holds once a run
 * completes. Explore is the header's action, the one way in — and a run watched here to its end
 * goes straight there: what the run was for is to explore what it wrote. So does a run this tab
 * started that ended before the page saw it under way, as New graph's build can (`takeRun`); a
 * graph opened completed from the list stays here.
 */
export default function GraphPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const graph = useGraph(id);
  const problem = runProblem(graph);
  const router = useRouter();
  const watched = useRef(false);
  useEffect(() => {
    if (isRunning(graph.status)) watched.current = true;
    else if (graph.status === "completed") {
      // Taken first, so a run this page watched does not leave its end for a later visit.
      if (takeRun(id) || watched.current) router.replace(`/graphs/${id}/discover`);
    } else if (graph.status === "failed" || graph.status === "cancelled") takeRun(id);
  }, [graph.status, id, router]);
  return (
    <div className="flex flex-col gap-8">
      {problem && <ProblemView error={problem} />}
      {graph.output && (
        <Summary>
          <SummaryCopy copy={`Copy the ${lower(WORDS.output)} location`} label="Location" value={graph.output} />
        </Summary>
      )}
      {graph.status === "completed" ? (
        <Boundary
          fallback={
            <Loading>
              <OverviewLoading />
            </Loading>
          }
        >
          <Overview graph={graph} />
        </Boundary>
      ) : (
        <p className="text-muted-foreground text-sm">
          {graph.status === "draft"
            ? `A draft is not run: edit its ${lower(WORDS.recipe)}, then create it.`
            : graph.started_at
              ? `What the ${lower(WORDS.output)} holds shows once a ${lower(WORDS.run)} completes.`
              : `Never run. ${WORDS.run} it to write its ${lower(WORDS.output)}.`}
        </p>
      )}
    </div>
  );
}
