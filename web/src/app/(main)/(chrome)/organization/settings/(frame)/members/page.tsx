"use client";

import { useMemo, useState } from "react";
import { UserPlus, Users } from "lucide-react";
import { MenuItem } from "@kanzo-tech/ui";
import { actionsColumn, type ColumnDef, DataTableFacetFilter } from "@kanzo-tech/ui/table";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useSession } from "@kanzo-tech/auth";
import { Boundary, Loading } from "@/components/boundary";
import { ConfirmDelete } from "@/components/confirm-delete";
import { personColumn, roleColumn } from "@/components/people-columns";
import { ResourceTable } from "@/components/resource-list";
import { SettingsPage } from "@/components/settings-frame";
import { $api, invalidate, type Schemas } from "@/lib/api/client";
import { settled } from "@/lib/api/settled";
import { useBranding } from "@/lib/branding-context";
import { invitationsQuery, members, membersQuery, roleOf } from "@/lib/members";
import { WORKSPACE_SETTINGS } from "@/lib/settings";
import { formatDay } from "@/lib/ui/format";

/**
 * **Settings › Members** — who is in the workspace and as what, who is invited, and the people
 * outside it that a graph was shared with, in one table filtered by role (#223, #227). Inviting is a
 * screen of its own. Members and invitations are kanzo-ui's members API (`lib/members.ts`), never
 * keasy's server; the people outside, and the graphs shared with anyone, are keasy's grants
 * (`/v1/grants`). Keycloak keeps neither who added someone nor when, so the table has no *Added by*.
 * The last Owner cannot be made a Member or removed: the members API refuses it
 * (`members/last-manager`), and its problem is the toast.
 */
type Row = {
  id: string;
  name: string;
  detail: string;
  role: "owner" | "member" | "external" | "invited";
  graphs: string;
  /** An invitation's expiry, epoch ms. */
  expires?: number;
};

const names = (p: Schemas["PersonGrants"] | undefined) =>
  p?.graphs.map((g) => g.name ?? g.id.slice(0, 8)).join(", ") ?? "";

/** Never drawn while you are listed; the table owes one for the day the members service answers none. */
const EMPTY = { icon: <Users />, title: "No members", description: "Invite people to work in this workspace." };

export default function MembersPage() {
  const workspace = useBranding().name;
  return (
    <SettingsPage
      description={`Who is in ${workspace} and as what, who is invited, and the people outside it that a graph was shared with.`}
      title="Members"
      table
    >
      <Boundary
        fallback={
          <Loading>
            <ResourceTable columns={[]} empty={EMPTY} loading noun="people" rows={[]} />
          </Loading>
        }
      >
        <People workspace={workspace} />
      </Boundary>
    </SettingsPage>
  );
}

function People({ workspace }: { workspace: string }) {
  const me = useSession().session?.user.id;
  const queryClient = useQueryClient();
  const people = settled(useSuspenseQuery(membersQuery));
  const invitations = settled(useSuspenseQuery(invitationsQuery));
  const grants = settled($api.useSuspenseQuery("get", "/v1/grants"));
  const [removing, setRemoving] = useState<Row | null>(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["members"] });
  const act = useMutation({
    mutationFn: (run: () => Promise<unknown>) => run(),
    onSuccess: refresh,
    meta: { failure: "The change was not made" },
  });
  const { mutate: removeEverywhere } = $api.useMutation("delete", "/v1/grants/{sub}", {
    meta: { success: "Removed from every graph", failure: "They were not removed", invalidates: ["/v1/grants"] },
  });

  const rows = useMemo<Row[]>(() => {
    const bySub = new Map(grants.map((p) => [p.sub, p]));
    return [
      ...people.map((m) => ({
        id: m.id,
        name: m.name || m.email,
        detail: m.email,
        role: roleOf(m),
        graphs: names(bySub.get(m.id)),
      })),
      ...invitations.map((i) => ({
        id: i.id,
        name: i.email,
        detail: `Invited as ${i.role === "owner" ? "Owner" : "Member"}`,
        role: "invited" as const,
        graphs: "",
        expires: i.expiresAt,
      })),
      ...grants
        .filter((p) => p.external)
        .map((p) => ({
          id: p.sub,
          name: p.name,
          detail: "Outside the workspace",
          role: "external" as const,
          graphs: names(p),
        })),
    ];
  }, [people, invitations, grants]);

  const columns = useMemo<ColumnDef<Row>[]>(
    () => [
      personColumn((r) => ({ name: r.name, detail: r.detail })),
      roleColumn((r) => r.role),
      {
        id: "graphs",
        header: "Graphs shared",
        cell: ({ row }) => (
          <span className="text-muted-foreground">
            {row.original.expires
              ? `Expires ${formatDay(new Date(row.original.expires).toISOString())}`
              : row.original.graphs}
          </span>
        ),
      },
      actionsColumn<Row>({
        label: (row) => `Actions for ${row.original.name}`,
        menu: ({ original: r }) =>
          r.role === "invited" ? (
            <>
              <MenuItem onSelect={() => act.mutate(() => members.resend(r.id))} value="resend">
                Resend
              </MenuItem>
              <MenuItem onSelect={() => act.mutate(() => members.revoke(r.id))} value="revoke" variant="destructive">
                Revoke
              </MenuItem>
            </>
          ) : r.role === "external" ? (
            <MenuItem
              onSelect={() => removeEverywhere({ params: { path: { sub: r.id } } })}
              value="remove"
              variant="destructive"
            >
              Remove from every graph
            </MenuItem>
          ) : (
            <>
              <MenuItem
                onSelect={() => act.mutate(() => members.setRole(r.id, r.role === "owner" ? "member" : "owner"))}
                value="role"
              >
                {r.role === "owner" ? "Make Member" : "Make Owner"}
              </MenuItem>
              <MenuItem onSelect={() => setRemoving(r)} value="remove" variant="destructive">
                {r.id === me ? `Leave ${workspace}` : `Remove from ${workspace}`}
              </MenuItem>
            </>
          ),
      }),
    ],
    [workspace, me, act, removeEverywhere],
  );

  return (
    <>
      <ResourceTable
        columns={columns}
        create={{ label: "Invite", href: `${WORKSPACE_SETTINGS}/members/invite`, icon: <UserPlus /> }}
        empty={EMPTY}
        filters={<DataTableFacetFilter column="role" label="Role" />}
        noun="people"
        rows={rows}
      />
      <ConfirmDelete
        description={(r) => `${r.name} loses their role in ${workspace}. Their account stays.`}
        onClose={() => setRemoving(null)}
        onDelete={(r) => act.mutate(() => members.remove(r.id).then(() => invalidate("/v1/grants")))}
        target={removing}
        title="Remove them from the workspace?"
      />
    </>
  );
}
