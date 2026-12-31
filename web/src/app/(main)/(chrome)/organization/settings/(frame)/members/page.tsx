"use client";

import { useMemo } from "react";
import { UserPlus } from "lucide-react";
import { MenuItem, SectionBody, SectionRoot } from "@kanzo-tech/ui";
import { actionsColumn, type ColumnDef, DataTableFacetFilter } from "@kanzo-tech/ui/table";
import { personColumn, roleColumn } from "@/components/people-columns";
import { ResourceTable } from "@/components/resource-list";
import { Pending, SettingsTitle } from "@/components/settings-frame";
import { useBranding } from "@/lib/branding-context";
import { INVITATIONS, MEMBERS } from "@/lib/pending";
import { WORKSPACE_SETTINGS } from "@/lib/settings";
import { formatDay } from "@/lib/ui/format";

/**
 * **Settings › Members** — who is in the workspace and as what, and the people outside it that a
 * graph was shared with, in one table filtered by role (#223, #227). Inviting is a screen of its own.
 * The rows come from the members API of `services/auth`, not keasy's server: keasy's server never
 * touches members (the design's *Un server fino*). Keycloak keeps neither who added someone nor
 * when, so the table has no *Added by*; a pending invitation is a row, filtered as *Invited*.
 */
/** A row: someone in the workspace or holding a grant in it, or an invitation not yet accepted. */
type Row = { id: string; name: string; email: string; role: "owner" | "member" | "external" | "invited"; graphs: string; expires?: string };

const rows: Row[] = [
  ...MEMBERS.map((m) => ({ id: m.id, name: m.name, email: m.email, role: m.roles[0] ?? ("external" as const), graphs: m.graphs })),
  ...INVITATIONS.map((i) => ({ id: i.id, name: i.email, email: `Invited as ${i.role === "owner" ? "Owner" : "Member"}`, role: "invited" as const, graphs: "", expires: new Date(i.expiresAt).toISOString() })),
];

export default function MembersPage() {
  const workspace = useBranding().name;
  const columns = useMemo<ColumnDef<Row>[]>(
    () => [
      personColumn((r) => ({ name: r.name, detail: r.email })),
      roleColumn((r) => r.role),
      {
        id: "graphs",
        header: "Graphs",
        cell: ({ row }) => (
          <span className="text-muted-foreground">{row.original.expires ? `Expires ${formatDay(row.original.expires)}` : row.original.graphs}</span>
        ),
      },
      actionsColumn<Row>({
        label: (row) => `Actions for ${row.original.name}`,
        menu: (row) =>
          row.original.role === "invited" ? (
            <>
              <MenuItem value="resend">Resend</MenuItem>
              <MenuItem value="revoke" variant="destructive">
                Revoke
              </MenuItem>
            </>
          ) : row.original.role === "external" ? (
            <MenuItem value="remove" variant="destructive">
              Remove from every graph
            </MenuItem>
          ) : (
            <>
              <MenuItem value="role">{row.original.role === "owner" ? "Make Member" : "Make Owner"}</MenuItem>
              <MenuItem value="remove" variant="destructive">
                Remove from {workspace}
              </MenuItem>
            </>
          ),
      }),
    ],
    [workspace],
  );

  return (
    <SectionRoot>
      <SettingsTitle
        actions={<Pending issue="#223" />}
        description={`Who is in ${workspace} and as what, who is invited, and the people outside it that a graph was shared with.`}
        title="Members"
      />
      <SectionBody className="overflow-hidden" scale="page">
        <ResourceTable
          columns={columns}
          create={{ label: "Invite", href: `${WORKSPACE_SETTINGS}/members/invite`, icon: <UserPlus /> }}
          filters={<DataTableFacetFilter column="role" label="Role" />}
          noun="people"
          rows={rows}
        />
      </SectionBody>
    </SectionRoot>
  );
}
