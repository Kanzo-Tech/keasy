import type { Badge } from "@kanzo-tech/ui";
import type { Schemas } from "@/lib/api/client";
import type { Wire } from "@/lib/errors";
import { blocked } from "@/lib/permissions";
import { lower, WORDS } from "@/lib/vocabulary";

type Graph = Schemas["Graph"];
type GraphStatus = Schemas["GraphStatus"];

/** How each status reads, in the list and on the page alike. */
export const STATUS: Record<GraphStatus, { label: string; variant: React.ComponentProps<typeof Badge>["variant"] }> = {
  draft: { label: "Draft", variant: "secondary" },
  idle: { label: "Ready", variant: "secondary" },
  running: { label: "Running", variant: "info" },
  completed: { label: "Completed", variant: "success" },
  failed: { label: "Failed", variant: "destructive" },
  cancelled: { label: "Cancelled", variant: "secondary" },
};

/**
 * The graph that already writes to `folder` in `location`, other than `self`: a folder holds one graph's
 * output, and only drafts may share one (the server's `graph/folder-taken`). Asked before a build
 * from the graphs the page already lists, so Build says so before anything is made; the server's
 * refusal still decides a race. *What would reverse it:* a list too long to load on a build screen —
 * then the server answers whether a folder is free, by itself.
 */
export function folderHolder(graphs: readonly Graph[], location: string, folder: string, self?: string): Graph | undefined {
  return graphs.find((g) => g.id !== self && g.status !== "draft" && g.location === location && g.folder === folder);
}

/** Whether a run is under way: the one status a page polls for, since it ends on its own. */
export function isRunning(status: GraphStatus): boolean {
  return status === "running";
}

export function hasRunningGraphs(graphs: Graph[] | undefined): boolean {
  return graphs?.some((j) => isRunning(j.status)) ?? false;
}

/**
 * How often a page asks after a run under way: soon enough that a finished run shows within a
 * breath, and a tenth of a request a second against the server's twenty per caller.
 */
const GRAPH_POLL_MS = 2_000;

/**
 * A `refetchInterval` that polls every {@link GRAPH_POLL_MS} while `running(data)`, and stops once the
 * query is in error — a dead API is not asked forever, and the failure, not the last good answer,
 * is shown.
 */
export function pollWhile<T>(running: (data: T | undefined) => boolean) {
  return (query: { state: { status: string; data: T | undefined } }): number | false =>
    query.state.status !== "error" && running(query.state.data) ? GRAPH_POLL_MS : false;
}

/** Why a failed run failed: the problem the browser stored, opaque to the server. */
export function runProblem(graph: Graph): Wire | null {
  return (graph.problem as Wire | undefined) ?? null;
}

/** What the header's one primary slot holds. */
export type PrimaryKind = "edit" | "run" | "stop" | "recover" | "explore" | "run-again";

export interface Primary {
  kind: PrimaryKind;
  label: string;
  /** Why it cannot be done now; unset when it can. */
  blocked?: string;
}

export interface Viewer {
  /** The caller is a member here: whether they could ever edit, run or stop a graph. */
  member: boolean;
  /** The caller's `sub`. */
  me: string | undefined;
  /** This tab runs the graph now. */
  runsHere: boolean;
}

const NO_OUTPUT = `No ${lower(WORDS.output)} yet`;

/**
 * The header's primary action for `graph`, as `viewer` sees it. What the role can never do is not
 * offered — a guest is shown Explore, disabled until there is output; what cannot be done now is
 * offered disabled, with the reason.
 */
export function primaryAction(graph: Graph, { member, me, runsHere }: Viewer): Primary {
  const explore: Primary = { kind: "explore", label: WORDS.explore };
  if (graph.status === "completed") return explore;
  if (!member) return { ...explore, blocked: NO_OUTPUT };
  // Editing a draft manages the graph and running it operates it: its Writers' both — its owner, a
  // member it was shared with as Writer, a workspace owner (docs/design/permissions.md).
  const may = (action: "operate" | "manage", p: Primary): Primary => {
    const reason = blocked(graph, action, lower(WORDS.graph));
    return reason ? { ...p, blocked: reason } : p;
  };
  switch (graph.status) {
    case "draft":
      return may("manage", { kind: "edit", label: `Edit ${lower(WORDS.recipe)}` });
    case "idle":
      return may("operate", { kind: "run", label: WORDS.run });
    case "failed":
    case "cancelled":
      return may("operate", { kind: "run-again", label: `${WORDS.run} again` });
    case "running": {
      const stop: Primary = { kind: "stop", label: "Stop" };
      if (runsHere) return graph.cancel_requested ? { ...stop, blocked: "Stopping…" } : stop;
      // The run is ours, and no tab of this page runs it: the tab that did reloaded or closed.
      if (me && graph.runner?.id === me) return { kind: "recover", label: `Mark failed and ${lower(WORDS.run)} again` };
      if (!graph.can_stop) return { ...stop, blocked: "Only whoever runs it, its owner or a workspace owner can stop it" };
      return graph.cancel_requested ? { ...stop, blocked: "Stopping…" } : stop;
    }
  }
}
