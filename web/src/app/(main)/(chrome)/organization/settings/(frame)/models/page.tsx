"use client";

import { useMemo, useState } from "react";
import { Sparkles } from "lucide-react";
import { Badge, MenuItem, SectionBody, SectionRoot } from "@kanzo-tech/ui";
import { actionsColumn, type ColumnDef, DataTableFacetFilter, facetFilterFn } from "@kanzo-tech/ui/table";
import { useRouter } from "@kanzo-tech/navigation/next";
import { Where } from "@/components/ai-where";
import { ConfirmDelete } from "@/components/confirm-delete";
import { nameColumn } from "@/components/resource-columns";
import { ResourceList } from "@/components/resource-list";
import { SettingsTitle } from "@/components/settings-frame";
import { $api } from "@/lib/api/client";
import { AI_PROVIDERS, type AiConnection, providerOf } from "@/lib/ai";
import { WORKSPACE_SETTINGS } from "@/lib/settings";
import { formatDay } from "@/lib/ui/format";

const CHANGES = ["/v1/ai/connections"] as const;

/**
 * **Settings › Models** — the workspace's models, in the table every list here is: each row a
 * connection keasy's server calls with its key, and the models of it members may pick. Adding one is
 * a screen of its own (`models/new`), as New connection is; no dialog.
 */
export default function WorkspaceModelsPage() {
  const router = useRouter();
  const [deleting, setDeleting] = useState<AiConnection | null>(null);
  const { mutate: remove } = $api.useMutation("delete", "/v1/ai/connections/{id}", {
    meta: { success: "Model removed", failure: "The model was not removed", invalidates: CHANGES },
  });

  const columns = useMemo<ColumnDef<AiConnection>[]>(
    () => [
      nameColumn((c) => c.name),
      {
        id: "provider",
        accessorFn: (c) => AI_PROVIDERS[providerOf(c.base_url)].label,
        header: "Provider",
        filterFn: facetFilterFn,
      },
      {
        id: "models",
        header: "Models",
        cell: ({ row }) => (
          <span className="flex flex-wrap gap-1">
            {row.original.models.map((m) => (
              <Badge className="font-mono" key={m} variant="outline">
                {m}
              </Badge>
            ))}
          </span>
        ),
      },
      {
        id: "where",
        header: "Reached at",
        cell: ({ row }) => <Where connection={row.original} />,
      },
      {
        id: "key",
        header: "Key",
        cell: ({ row }) =>
          row.original.has_key ? <Badge variant="secondary">Sealed</Badge> : <span className="text-muted-foreground">None</span>,
      },
      {
        id: "updated_by",
        header: "Updated by",
        cell: ({ row }) => (
          <span className="flex flex-col">
            <span>{row.original.updated_by.name}</span>
            <span className="text-muted-foreground text-xs">{formatDay(row.original.updated_at)}</span>
          </span>
        ),
      },
      actionsColumn<AiConnection>({
        label: (row) => `Actions for ${row.original.name}`,
        menu: (row) => (
          <>
            <MenuItem onSelect={() => router.push(`${WORKSPACE_SETTINGS}/models/${row.original.id}`)} value="edit">
              Edit
            </MenuItem>
            <MenuItem onSelect={() => setDeleting(row.original)} value="delete" variant="destructive">
              Delete
            </MenuItem>
          </>
        ),
      }),
    ],
    [router],
  );

  return (
    <SectionRoot>
      <SettingsTitle
        description="The models every member can use. Every call goes through keasy's server, which holds the key: it is sealed and never shown again."
        title="Models"
      />
      <SectionBody className="overflow-hidden" scale="page">
        <ResourceList
          columns={columns}
          create={{ label: "Add model", href: `${WORKSPACE_SETTINGS}/models/new` }}
          empty={{
            icon: <Sparkles />,
            title: "No models",
            description: "Add one, and Ask and the Assistant turn on for every member.",
          }}
          filters={<DataTableFacetFilter column="provider" label="Provider" />}
          href={(c) => `${WORKSPACE_SETTINGS}/models/${c.id}`}
          noun="models"
          query={$api.queryOptions("get", "/v1/ai/connections", {}, { select: (s) => s.connections })}
        />
        <ConfirmDelete
          description={(c) => `${c.name} and its key go, and members can no longer pick ${c.models.join(", ")}.`}
          onClose={() => setDeleting(null)}
          onDelete={(c) => remove({ params: { path: { id: c.id } } })}
          target={deleting}
          title="Delete this model?"
        />
      </SectionBody>
    </SectionRoot>
  );
}
