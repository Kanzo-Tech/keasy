"use client";

import type { ReactNode } from "react";
import { Badge, Clipboard, ClipboardTrigger, DataList, DataListItem, DataListItemLabel, DataListItemValue } from "@kanzo-tech/ui";

/**
 * A resource's summary, the same for a connection and a graph: its short facts are badges in the
 * header, beside its status; here go the values to paste elsewhere, each as wide as it is.
 */
export function Summary({ children }: { children: ReactNode }) {
  return (
    <DataList className="grid gap-x-12 gap-y-4 sm:auto-cols-max sm:grid-flow-col" orientation="vertical">
      {children}
    </DataList>
  );
}

/** One value of a summary, as a badge with its copy button. */
export function SummaryCopy({ label, value, copy }: { label: string; value: string; copy: string }) {
  return (
    <DataListItem>
      <DataListItemLabel>{label}</DataListItemLabel>
      <DataListItemValue className="flex min-w-0 items-center gap-1">
        <Badge className="min-w-0 max-w-full font-mono" variant="outline">
          <span className="truncate">{value}</span>
        </Badge>
        <Clipboard className="w-auto" timeout={1200} value={value}>
          <ClipboardTrigger aria-label={copy} />
        </Clipboard>
      </DataListItemValue>
    </DataListItem>
  );
}
