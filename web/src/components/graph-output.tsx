"use client";

import { Database } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@kanzo-tech/ui";
import type { Schemas } from "@/lib/api/client";

/**
 * Where a graph's output is written — the workspace's managed storage, and a folder under it — said
 * quietly in a status bar, as an editor's footer says a file's path: `@Sinks/nobel/`. Nobody picks
 * it: a graph lands where the Owner set the managed storage (Unity Catalog's managed location), and
 * keeps that place when the Owner later moves it. `managed` is `null` while the workspace has none,
 * which holds Build up: said here in the destructive colour, with who sets it. New graph's and
 * Import RDF's are this one.
 *
 * *What would reverse it:* a graph written to a location of its creator's choosing — Unity
 * Catalog's external table — which would bring back a picker over the locations they write.
 */
export function GraphOutput({
  managed,
  folder,
  invalid = false,
}: {
  managed: Schemas["ManagedStorage"] | null;
  folder: string;
  invalid?: boolean;
}) {
  const path = managed ? [managed.external_location, managed.path, folder].filter(Boolean).join("/") : null;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className="flex min-w-0 items-center gap-1.5 px-2 font-mono text-muted-foreground text-xs data-[invalid]:text-destructive [&_svg]:size-3.5 [&_svg]:shrink-0"
          data-invalid={invalid || !managed ? "" : undefined}
        >
          <Database aria-hidden />
          <span className="truncate">{path ? `@${path}/` : "No managed storage"}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent>
        {managed
          ? "Where the graph lands: the workspace's managed storage"
          : "A workspace owner sets where graphs land, in Settings › General"}
      </TooltipContent>
    </Tooltip>
  );
}
