"use client";

import { ScrollArea } from "@kanzo-tech/ui";
import { GraphInspector, GraphSearch, useGraphState } from "@kanzo-tech/graph";
import { Boundary } from "@/components/boundary";
import { GraphAssumptions } from "./graph-assumptions";

/**
 * The Info panel: find something and go to it, then read what matters about it — its figures, each
 * placed among its type's, and its relations, each selecting those neighbours on the canvas — and
 * what the assistant decided. That last is about the graph, not about a node, so it is shown only
 * while no node is: beside one it was a second heading over the node's own.
 */
export function GraphInfo() {
  const focused = useGraphState((s) => s.focus !== null);
  return (
    <div className="flex h-full flex-col">
      <div className="shrink-0 border-b border-border p-2">
        <GraphSearch translations={{ placeholder: "Find anything in the graph…" }} />
      </div>
      {/* The padding inside the scroll, as in Settings: on the area it would cut off a tile's focus ring. */}
      <ScrollArea className="min-h-0 flex-1" orientation="vertical">
        <div className="p-3">
          {/* Its own boundary: the inspector does not wait on the graph's record, nor fail with it. */}
          {!focused && (
            <Boundary fallback={null}>
              <GraphAssumptions />
            </Boundary>
          )}
          <GraphInspector />
        </div>
      </ScrollArea>
    </div>
  );
}
