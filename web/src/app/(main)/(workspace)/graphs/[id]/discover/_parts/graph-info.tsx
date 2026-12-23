"use client";

import { InfoIcon } from "lucide-react";
import { ScrollArea } from "@kanzo-tech/ui";
import { GraphInspector, GraphSearch, useGraphState } from "@kanzo-tech/graph";
import { Boundary } from "@/components/boundary";
import { DockEmpty } from "./dock-empty";
import { GraphAssumptions } from "./graph-assumptions";

/**
 * The Info panel: find something and go to it, then read what matters about it — its figures, each
 * placed among its type's, and its relations, each selecting those neighbours on the canvas.
 *
 * With nothing selected it says how to select something, as every empty panel does (`DockEmpty`), and
 * under it what the assistant decided: that is about the graph, not about a node, so it is shown only
 * while no node is. The inspector's own one-line hint is not drawn: it read as a stray line under a
 * list. *What would reverse it:* something the graph as a whole has to say that a reader looks for
 * here, which would make this the graph's summary rather than an empty state.
 */
export function GraphInfo() {
  const focused = useGraphState((s) => s.focus !== null);
  return (
    <div className="flex h-full flex-col">
      <div className="shrink-0 border-b border-border p-2">
        <GraphSearch translations={{ placeholder: "Find anything in the graph…" }} />
      </div>
      {focused ? (
        // The padding inside the scroll, as in Settings: on the area it would cut off a tile's focus ring.
        <ScrollArea className="min-h-0 flex-1" orientation="vertical">
          <div className="p-3">
            <GraphInspector />
          </div>
        </ScrollArea>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <DockEmpty icon={<InfoIcon />}>Click a node, or find one above, to see what matters about it.</DockEmpty>
          {/* Its own boundary: the panel does not wait on the graph's record, nor fail with it. */}
          <Boundary fallback={null}>
            <GraphAssumptions />
          </Boundary>
        </div>
      )}
    </div>
  );
}
