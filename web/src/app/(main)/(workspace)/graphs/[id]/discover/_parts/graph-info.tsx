"use client";

import { ScrollArea } from "@kanzo-tech/ui";
import { GraphInspector, GraphSearch } from "@kanzo-tech/graph";
import { Boundary } from "@/components/boundary";
import { GraphAssumptions } from "./graph-assumptions";

/**
 * The Info panel: find something and go to it, then read what matters about it — its figures, each
 * placed among its type's, and its relations, each selecting those neighbours on the canvas — and
 * what the assistant decided.
 */
export function GraphInfo() {
  return (
    <div className="flex h-full flex-col">
      <div className="shrink-0 border-b border-border p-2">
        <GraphSearch translations={{ placeholder: "Find anything in the graph…" }} />
      </div>
      {/* The padding inside the scroll, as in Settings: on the area it would cut off a tile's focus ring. */}
      <ScrollArea className="min-h-0 flex-1" orientation="vertical">
        <div className="p-3">
          {/* Its own boundary: the inspector does not wait on the graph's record, nor fail with it. */}
          <Boundary fallback={null}>
            <GraphAssumptions />
          </Boundary>
          <GraphInspector />
        </div>
      </ScrollArea>
    </div>
  );
}
