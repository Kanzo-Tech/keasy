"use client";

import { useMemo, useState } from "react";
import { Info, KeyRound, Sparkles } from "lucide-react";
import { Alert, AlertDescription, AlertTitle, Badge, MenuItem } from "@kanzo-tech/ui";
import { actionsColumn, type ColumnDef, DataTableFacetFilter, facetFilterFn } from "@kanzo-tech/ui/table";
import { useRouter } from "@kanzo-tech/navigation/next";
import { Where } from "@/components/ai-where";
import { Boundary, Loading } from "@/components/boundary";
import { ConfirmDelete } from "@/components/confirm-delete";
import { nameColumn } from "@/components/resource-columns";
import { ResourceTable } from "@/components/resource-list";
import { SettingsPage } from "@/components/settings-frame";
import { $api } from "@/lib/api/client";
import { settled } from "@/lib/api/settled";
import { type AiConnection, AI_PROVIDERS, providerOf, useAiSettings } from "@/lib/ai";
import { useBranding } from "@/lib/branding-context";
import { PERSONAL_SETTINGS } from "@/lib/settings";

/** A model you can use here: the workspace's, inherited, or one of your own. */
type Row = AiConnection & { yours: boolean };

/**
 * **Your settings › Models** — what you can use in this workspace, in one table: its models,
 * inherited with nothing to set up, and your own (`/v1/me/ai/connections`), asked before them and by
 * you alone. As GitHub Copilot and Cursor do it: the organization's are inherited, yours add to them,
 * and the organization decides whether yours are taken (*Members can use their own AI keys*). While
 * it does not, yours stay listed — you may still delete them — and no new one is offered.
 */
export default function PersonalModelsPage() {
  const workspace = useBranding().name;
  // Every read is under the boundary: a suspense query above it runs in the server's render, where
  // its relative URL has no origin, and the page answers 500.
  return (
    <SettingsPage
      description={`${workspace}'s models are yours to use with nothing to set up. Add your own and it is used before them, by you alone.`}
      title="Models"
      table
    >
      <Boundary
        fallback={
          <Loading>
            <Models allowed={false} loading rows={[]} workspace={workspace} />
          </Loading>
        }
      >
        <Listed workspace={workspace} />
      </Boundary>
    </SettingsPage>
  );
}

function Listed({ workspace }: { workspace: string }) {
  const allowed = settled($api.useSuspenseQuery("get", "/v1/workspace")).settings.personal_ai;
  const { connections } = useAiSettings();
  const mine = settled($api.useSuspenseQuery("get", "/v1/me/ai/connections")).connections;
  const rows = useMemo<Row[]>(
    () => [...mine.map((c) => ({ ...c, yours: true })), ...connections.map((c) => ({ ...c, yours: false }))],
    [mine, connections],
  );
  return (
    <>
      {!allowed && (
        <Alert className="mb-4" variant="info">
          <Info />
          <AlertTitle>{workspace} uses its own models only</AlertTitle>
          <AlertDescription>
            A key of yours is not taken here, so none can be added. An Owner can let members use their own.
          </AlertDescription>
        </Alert>
      )}
      <Models allowed={allowed} rows={rows} workspace={workspace} />
    </>
  );
}

function Models({
  rows,
  workspace,
  allowed,
  loading,
}: {
  rows: Row[];
  workspace: string;
  allowed: boolean;
  loading?: boolean;
}) {
  const router = useRouter();
  const [deleting, setDeleting] = useState<Row | null>(null);
  const { mutate: remove } = $api.useMutation("delete", "/v1/me/ai/connections/{id}", {
    meta: { success: "Model deleted", failure: "The model was not deleted", invalidates: ["/v1/me/ai/connections"] },
  });
  const columns = useMemo<ColumnDef<Row>[]>(
    () => [
      nameColumn((r) => r.name),
      {
        id: "from",
        accessorFn: (r) => (r.yours ? "Your key" : workspace),
        header: "From",
        filterFn: facetFilterFn,
        cell: ({ row }) => (
          <Badge variant={row.original.yours ? "info" : "outline"}>{row.original.yours ? "Your key" : workspace}</Badge>
        ),
      },
      { id: "provider", accessorFn: (r) => AI_PROVIDERS[providerOf(r.base_url)].label, header: "Provider" },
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
      { id: "where", header: "Reached at", cell: ({ row }) => <Where connection={row.original} /> },
      actionsColumn<Row>({
        label: (row) => `Actions for ${row.original.name}`,
        menu: (row) =>
          row.original.yours ? (
            <>
              {allowed && (
                <MenuItem onSelect={() => router.push(`${PERSONAL_SETTINGS}/models/${row.original.id}`)} value="edit">
                  Edit
                </MenuItem>
              )}
              <MenuItem onSelect={() => setDeleting(row.original)} value="delete" variant="destructive">
                Delete
              </MenuItem>
            </>
          ) : null,
      }),
    ],
    [workspace, allowed, router],
  );
  return (
    <>
      <ResourceTable
        columns={columns}
        create={
          allowed ? { label: "Add your key", href: `${PERSONAL_SETTINGS}/models/new`, icon: <KeyRound /> } : undefined
        }
        empty={{
          icon: <Sparkles />,
          title: "No models",
          description: allowed
            ? `${workspace} has no models yet. Add your own key, or ask an Owner to add one for everyone.`
            : `${workspace} has no models yet. An Owner adds them, for everyone.`,
        }}
        filters={<DataTableFacetFilter column="from" label="From" />}
        loading={loading}
        noun="models"
        rows={rows}
      />
      <ConfirmDelete
        description={(r) => `${r.name} and the key sealed for it go. The workspace's models stay.`}
        onClose={() => setDeleting(null)}
        onDelete={(r) => remove({ params: { path: { id: r.id } } })}
        target={deleting}
        title="Delete your model?"
      />
    </>
  );
}
