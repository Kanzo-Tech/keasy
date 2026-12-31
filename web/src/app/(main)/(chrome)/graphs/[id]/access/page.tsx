"use client";

import { use, useMemo } from "react";
import { UserPlus, Users } from "lucide-react";
import { Badge, MenuItem } from "@kanzo-tech/ui";
import { actionsColumn, type ColumnDef, DataTableFacetFilter, facetFilterFn } from "@kanzo-tech/ui/table";
import { Boundary, Loading } from "@/components/boundary";
import { personColumn, roleColumn } from "@/components/people-columns";
import { ResourceTable } from "@/components/resource-list";
import { $api, type Schemas } from "@/lib/api/client";
import { settled } from "@/lib/api/settled";
import { useBranding } from "@/lib/branding-context";

type AccessEntry = Schemas["AccessEntry"];

/**
 * A graph's **Access**: who can read or change it and why, in the table every list here is (#224,
 * #226, #227). The effective role is the highest of three: an Owner of the workspace is a Writer of
 * every graph, a member holds the workspace's default, and a grant raises either. Someone outside
 * the workspace holds only a grant, and only as a Reader. *Because* says which; the server decides
 * it (`routes/access.rs`) and this only draws it. A Writer changes a member's grant here, and removes
 * anyone's; adding people is a screen of its own.
 */
/** Never drawn while the graph has an owner; the table owes one for the day it has none. */
const EMPTY = { icon: <Users />, title: "Nobody has access", description: "Add people to share this graph." };

export default function GraphAccessPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Boundary
        fallback={
          <Loading>
            <ResourceTable columns={[]} empty={EMPTY} loading noun="people" rows={[]} />
          </Loading>
        }
      >
        <Access id={id} />
      </Boundary>
    </div>
  );
}

function Access({ id }: { id: string }) {
  const workspace = useBranding().name;
  const access = settled($api.useSuspenseQuery("get", "/v1/graphs/{id}/access", { params: { path: { id } } }));
  const invalidates = ["/v1/graphs/{id}/access"] as const;
  const { mutate: grant } = $api.useMutation("put", "/v1/graphs/{id}/grants/{sub}", {
    meta: { success: "Access changed", failure: "The access was not changed", invalidates },
  });
  const { mutate: revoke } = $api.useMutation("delete", "/v1/graphs/{id}/grants/{sub}", {
    meta: { success: "Removed from the graph", failure: "They were not removed", invalidates },
  });
  const share = access.can.share;

  const columns = useMemo<ColumnDef<AccessEntry>[]>(() => {
    const because = (e: AccessEntry) =>
      e.external
        ? "External"
        : { owner: "Created it", workspace_owner: `Owner of ${workspace}`, default: "Workspace default", grant: "Shared" }[e.because];
    const path = (e: AccessEntry) => ({ params: { path: { id, sub: e.principal.id } } });
    return [
      personColumn((e) => ({ name: e.principal.name })),
      roleColumn((e) => e.role, "Access"),
      {
        id: "because",
        accessorFn: because,
        header: "Because",
        filterFn: facetFilterFn,
        cell: ({ row }) =>
          row.original.external ? (
            <Badge variant="warning">External</Badge>
          ) : (
            <span className="text-muted-foreground">{because(row.original)}</span>
          ),
      },
      actionsColumn<AccessEntry>({
        label: (row) => `Actions for ${row.original.principal.name}`,
        // What follows from the workspace — its Owners, the graph's creator — is not a grant to change here.
        menu: (row) => {
          const e = row.original;
          if (!share || e.because === "owner" || e.because === "workspace_owner") return null;
          const role = e.role === "writer" ? "reader" : "writer";
          return (
            <>
              {!e.external && (
                <MenuItem onSelect={() => grant({ ...path(e), body: { role, name: e.principal.name } })} value="role">
                  {role === "writer" ? "Make Writer" : "Make Reader"}
                </MenuItem>
              )}
              {e.because === "grant" && (
                <MenuItem onSelect={() => revoke(path(e))} value="remove" variant="destructive">
                  Remove
                </MenuItem>
              )}
            </>
          );
        },
      }),
    ];
  }, [workspace, id, share, grant, revoke]);

  return (
    <ResourceTable
      columns={columns}
      create={share ? { label: "Add people", href: `/graphs/${id}/share`, icon: <UserPlus /> } : undefined}
      empty={EMPTY}
      filters={<DataTableFacetFilter column="because" label="Because" />}
      noun="people"
      rows={access.entries}
    />
  );
}
