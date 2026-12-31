"use client";

import { use, useMemo } from "react";
import { UserPlus } from "lucide-react";
import { Badge, MenuItem } from "@kanzo-tech/ui";
import { actionsColumn, type ColumnDef, DataTableFacetFilter, facetFilterFn } from "@kanzo-tech/ui/table";
import { personColumn, roleColumn } from "@/components/people-columns";
import { ResourceTable } from "@/components/resource-list";
import { Pending } from "@/components/settings-frame";
import { useBranding } from "@/lib/branding-context";
import { ACCESS, type AccessEntry } from "@/lib/pending";

/**
 * A graph's **Access**: who can read or change it and why, in the table every list here is (#224,
 * #226, #227). The effective role is the highest of three: an Owner of the workspace is a Writer of
 * every graph, a member holds the workspace's default, and a grant raises either. Someone outside
 * the workspace holds only a grant, and only as a Reader. *Because* says which; the server decides
 * it in `Caller::may` and this only draws it. Sharing is a screen of its own.
 */
export default function GraphAccessPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const workspace = useBranding().name;
  const because = (e: AccessEntry) =>
    e.external ? "External" : { owner: "Created it", workspace_owner: `Owner of ${workspace}`, default: "Workspace default", grant: "Shared" }[e.because];

  const columns = useMemo<ColumnDef<AccessEntry>[]>(
    () => [
      personColumn((e) => ({ name: e.principal.name, detail: e.principal.email })),
      roleColumn((e) => e.role, "Access"),
      {
        id: "because",
        accessorFn: because,
        header: "Because",
        filterFn: facetFilterFn,
        cell: ({ row }) =>
          row.original.external ? <Badge variant="warning">External</Badge> : <span className="text-muted-foreground">{because(row.original)}</span>,
      },
      actionsColumn<AccessEntry>({
        label: (row) => `Actions for ${row.original.principal.name}`,
        // What follows from the workspace — its Owners, its default — is changed in its settings, not here.
        menu: (row) =>
          row.original.because !== "grant" ? null : (
            <>
              {!row.original.external && <MenuItem value="role">{row.original.role === "writer" ? "Make Reader" : "Make Writer"}</MenuItem>}
              <MenuItem value="remove" variant="destructive">
                Remove
              </MenuItem>
            </>
          ),
      }),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `because` reads only `workspace`
    [workspace],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <div className="flex justify-end">
        <Pending issue="#226" />
      </div>
      <ResourceTable
        columns={columns}
        create={{ label: "Add people", href: `/graphs/${id}/share`, icon: <UserPlus /> }}
        filters={<DataTableFacetFilter column="because" label="Because" />}
        noun="people"
        rows={ACCESS}
      />
    </div>
  );
}
