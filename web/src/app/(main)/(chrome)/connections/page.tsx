"use client";

import { useMemo, useState } from "react";
import { useRouter } from "@kanzo-tech/navigation/next";
import { Database } from "lucide-react";
import { Badge, MenuItem, SectionBody, SectionRoot, Tooltip, TooltipContent, TooltipTrigger, toast } from "@kanzo-tech/ui";
import { actionsColumn, type ColumnDef } from "@kanzo-tech/ui/table";
import { useSession } from "@kanzo-tech/auth";
import { BlockedMenuItem } from "@/components/blocked";
import { ConfirmDelete } from "@/components/confirm-delete";
import { createdByColumn, nameColumn } from "@/components/resource-columns";
import { ResourceList } from "@/components/resource-list";
import { ValidationBadge } from "@/components/validation-badge";
import { $api, connectionsQuery } from "@/lib/api/client";
import type { Connection } from "@/lib/connections";
import { blocked } from "@/lib/permissions";
import { WORKSPACE_SETTINGS } from "@/lib/settings";

const CHANGES = ["/v1/connections"] as const;

/**
 * The storage connections: those a program reads from, and the one graphs are written to, which an
 * Owner edits in Settings › General. A connection is a location and nothing more: what a
 * file in it is — data or a vocabulary — its format says (docs/design/assistant.md, *A dataset's
 * vocabulary is a file beside it*).
 */
export default function ConnectionsPage() {
  const { can } = useSession();
  const editor = can("editor");
  const admin = can("admin");
  const router = useRouter();
  const [deleting, setDeleting] = useState<Connection | null>(null);

  const { mutate: remove } = $api.useMutation("delete", "/v1/connections/{name}", {
    meta: { success: "Connection deleted", failure: "Failed to delete connection", invalidates: CHANGES },
  });
  const { mutate: validate } = $api.useMutation("post", "/v1/connections/{name}/validate", {
    meta: { failure: "Failed to validate", invalidates: CHANGES },
    onSuccess: (report) => {
      const failed = report.results.some((c) => c.result === "fail");
      toast.create({ title: failed ? "Validation failed" : "Validation passed", type: failed ? "error" : "success" });
    },
  });

  const columns = useMemo<ColumnDef<Connection>[]>(
    () => [
      nameColumn((c) => c.name),
      {
        id: "use",
        header: "Used as",
        cell: ({ row }) => (
          <span className="flex flex-wrap gap-1">
            {row.original.target.direction === "sink" ? (
              <Badge variant="secondary">Writes graphs</Badge>
            ) : (
              <Badge variant="outline">Reads data</Badge>
            )}
            {row.original.target.uploads && <Badge variant="outline">Accepts uploads</Badge>}
          </span>
        ),
      },
      {
        id: "target",
        header: "Location",
        cell: ({ row }) => (
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="block max-w-32 truncate font-mono text-muted-foreground text-xs xl:max-w-80">{row.original.target.url}</span>
            </TooltipTrigger>
            <TooltipContent>{row.original.target.url}</TooltipContent>
          </Tooltip>
        ),
      },
      {
        id: "status",
        header: "Status",
        cell: ({ row }) => <ValidationBadge report={row.original.validation} />,
      },
      createdByColumn(),
      actionsColumn<Connection>({
        label: (row) => `Actions for ${row.original.name}`,
        // A reader is offered nothing here. An editor tests any connection — testing operates it,
        // as on a seeded one — and is shown Delete disabled, with who may, on one they do not manage.
        menu: (row) =>
          row.original.target.direction === "sink" ? (
            admin ? (
              <MenuItem onSelect={() => router.push(`${WORKSPACE_SETTINGS}/general`)} value="storage">
                Edit in Settings › General
              </MenuItem>
            ) : null
          ) : editor ? (
            <>
              <BlockedMenuItem
                onSelect={() => validate({ params: { path: { name: row.original.name } } })}
                reason={blocked(row.original, "operate", "connection")}
                value="validate"
              >
                Test
              </BlockedMenuItem>
              <BlockedMenuItem
                onSelect={() => setDeleting(row.original)}
                reason={blocked(row.original, "manage", "connection")}
                value="delete"
                variant="destructive"
              >
                Delete
              </BlockedMenuItem>
            </>
          ) : null,
      }),
    ],
    [admin, editor, router, validate],
  );

  return (
    <SectionRoot>
      <SectionBody className="overflow-hidden" scale="page">
        <ResourceList
          columns={columns}
          create={editor ? { label: "Create connection", href: "/connections/new" } : undefined}
          empty={{
            icon: <Database />,
            title: "No connections",
            description: "Create a connection to get started.",
          }}
          href={(c) => `/connections/${encodeURIComponent(c.name)}`}
          noun="connections"
          query={connectionsQuery}
        />
        {/* Only a source is offered Delete, and no graph's record names the sources its program reads,
            so the warning cannot say which graphs read this one; the sink, which graphs do name, is
            edited in Settings › General, and the server refuses its delete with the graphs it holds. */}
        <ConfirmDelete
          description={(c) => `${c.name} and its record go. The files at ${c.target.url} stay there.`}
          onClose={() => setDeleting(null)}
          onDelete={(c) => remove({ params: { path: { name: c.name } } })}
          target={deleting}
          title="Delete this connection?"
        />
      </SectionBody>
    </SectionRoot>
  );
}
