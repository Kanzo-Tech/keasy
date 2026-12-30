"use client";

import { type ColumnDef, sortableHeader } from "@kanzo-tech/ui/table";
import type { Schemas } from "@/lib/api/client";
import { CreatedBy } from "@/components/provenance";

/**
 * The columns every resource list opens and closes with, so the lists read as one table: the name
 * first, sortable, and — before the actions — who created the row and the day under it. What a kind
 * of resource says in between (its status, where it lives) is its page's own.
 */

/** The row's name, as `name` words it. Its id is `name`, the column the list's search reads. */
export function nameColumn<T>(name: (row: T) => string): ColumnDef<T> {
  return {
    id: "name",
    accessorFn: name,
    header: sortableHeader("Name"),
    cell: ({ getValue }) => <span className="font-medium">{getValue<string>()}</span>,
  };
}

/** Who created the row, and the day under it. */
export function createdByColumn<T extends Schemas["Provenance"]>(): ColumnDef<T> {
  return {
    id: "created_by",
    header: "Created by",
    cell: ({ row }) => <CreatedBy of={row.original} />,
  };
}
