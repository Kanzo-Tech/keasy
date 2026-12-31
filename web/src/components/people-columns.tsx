"use client";

import { Avatar, AvatarFallback, Badge } from "@kanzo-tech/ui";
import { type ColumnDef, facetFilterFn, sortableHeader } from "@kanzo-tech/ui/table";
import { initials } from "@/lib/ui/format";

/**
 * The columns a list of people opens with — Members, a graph's Access, a location's Permissions —
 * so they read as one table: the person (avatar, name, the line under it) and their role as a badge
 * the list filters by. Its id is `name`, the column the list's search reads.
 */
export function personColumn<T>(person: (row: T) => { name: string; detail?: string }): ColumnDef<T> {
  return {
    id: "name",
    accessorFn: (row) => person(row).name,
    header: sortableHeader("Name"),
    cell: ({ row }) => {
      const { name, detail } = person(row.original);
      return (
        <span className="flex items-center gap-2">
          <Avatar className="size-7">
            <AvatarFallback>{initials(name)}</AvatarFallback>
          </Avatar>
          <span className="flex flex-col">
            <span className="font-medium">{name}</span>
            {detail && <span className="text-muted-foreground text-xs">{detail}</span>}
          </span>
        </span>
      );
    },
  };
}

/** How a role reads: the workspace's (Owner, Member), outside it (External), or a graph's (Writer, Reader). */
const ROLE: Record<string, { label: string; variant: "secondary" | "outline" | "warning" | "info" }> = {
  owner: { label: "Owner", variant: "secondary" },
  member: { label: "Member", variant: "outline" },
  external: { label: "External", variant: "warning" },
  invited: { label: "Invited", variant: "info" },
  writer: { label: "Writer", variant: "info" },
  reader: { label: "Reader", variant: "outline" },
};

export function roleColumn<T>(role: (row: T) => string, header = "Role"): ColumnDef<T> {
  return {
    id: "role",
    accessorFn: (row) => ROLE[role(row)]?.label ?? role(row),
    header,
    filterFn: facetFilterFn,
    cell: ({ row }) => {
      const r = ROLE[role(row.original)];
      return <Badge variant={r?.variant ?? "outline"}>{r?.label ?? role(row.original)}</Badge>;
    },
  };
}
