"use client";

import { useMemo } from "react";
import { KeyRound } from "lucide-react";
import { Badge, MenuItem, SectionBody, SectionRoot } from "@kanzo-tech/ui";
import { actionsColumn, type ColumnDef, DataTableFacetFilter, facetFilterFn } from "@kanzo-tech/ui/table";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Where } from "@/components/ai-where";
import { Boundary, Loading } from "@/components/boundary";
import { nameColumn } from "@/components/resource-columns";
import { ResourceTable } from "@/components/resource-list";
import { Pending, SettingsTitle } from "@/components/settings-frame";
import { $api } from "@/lib/api/client";
import { settled } from "@/lib/api/settled";
import { AI_PROVIDERS, providerOf } from "@/lib/ai";
import { useBranding } from "@/lib/branding-context";
import { PERSONAL_MODELS } from "@/lib/pending";
import { PERSONAL_SETTINGS } from "@/lib/settings";

/** A model you can use here: the workspace's, inherited, or one of your own. */
interface Row {
  id: string;
  name: string;
  yours: boolean;
  provider: string;
  models: string[];
  where: React.ReactNode;
}

const QUERY = $api.queryOptions("get", "/v1/ai/connections");

/**
 * **Your settings › Models** — what you can use in this workspace, in one table: its models,
 * inherited with nothing to set up, and any of your own, used before them and only by you. As
 * GitHub Copilot and Cursor do it: the organization's are inherited, yours add to them, and the
 * organization decides whether yours are allowed (D6, *Members can use their own AI keys*). Your key
 * is the same in every workspace, and each decides whether it takes it.
 */
export default function PersonalModelsPage() {
  const workspace = useBranding().name;
  const allowed = settled($api.useSuspenseQuery("get", "/v1/workspace")).settings.personal_ai;
  return (
    <SectionRoot>
      <SettingsTitle
        actions={<Pending issue="#230" />}
        description={
          allowed
            ? `${workspace}'s models are yours to use with nothing to set up. Add your own and it is used before them, by you alone.`
            : `${workspace}'s models are yours to use with nothing to set up. ${workspace} uses its own models only, so a key of yours is not taken here.`
        }
        title="Models"
      />
      <SectionBody className="overflow-hidden" scale="page">
        <Boundary
          fallback={
            <Loading>
              <Models allowed={allowed} loading rows={[]} workspace={workspace} />
            </Loading>
          }
        >
          <Inherited allowed={allowed} workspace={workspace} />
        </Boundary>
      </SectionBody>
    </SectionRoot>
  );
}

function Inherited({ workspace, allowed }: { workspace: string; allowed: boolean }) {
  const { connections } = settled(useSuspenseQuery(QUERY));
  const rows: Row[] = [
    ...connections.map((c) => ({
      id: c.id,
      name: c.name,
      yours: false,
      provider: AI_PROVIDERS[providerOf(c.base_url)].label,
      models: c.models,
      where: <Where connection={c} />,
    })),
    ...(allowed
      ? PERSONAL_MODELS.map((m) => ({ id: m.id, name: m.name, yours: true, provider: AI_PROVIDERS[m.provider].label, models: m.models, where: null }))
      : []),
  ];
  return <Models allowed={allowed} rows={rows} workspace={workspace} />;
}

function Models({ rows, workspace, allowed, loading }: { rows: Row[]; workspace: string; allowed: boolean; loading?: boolean }) {
  const columns = useMemo<ColumnDef<Row>[]>(
    () => [
      nameColumn((r) => r.name),
      {
        id: "from",
        accessorFn: (r) => (r.yours ? "Your key" : workspace),
        header: "From",
        filterFn: facetFilterFn,
        cell: ({ row }) => <Badge variant={row.original.yours ? "info" : "outline"}>{row.original.yours ? "Your key" : workspace}</Badge>,
      },
      { id: "provider", accessorFn: (r) => r.provider, header: "Provider" },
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
      { id: "where", header: "Reached at", cell: ({ row }) => row.original.where ?? <span className="text-muted-foreground">Its provider</span> },
      actionsColumn<Row>({
        label: (row) => `Actions for ${row.original.name}`,
        menu: (row) =>
          row.original.yours ? (
            <>
              <MenuItem value="key">Replace key</MenuItem>
              <MenuItem value="delete" variant="destructive">
                Delete
              </MenuItem>
            </>
          ) : null,
      }),
    ],
    [workspace],
  );
  return (
    <ResourceTable
      columns={columns}
      create={allowed ? { label: "Add your key", href: `${PERSONAL_SETTINGS}/models/new`, icon: <KeyRound /> } : undefined}
      filters={<DataTableFacetFilter column="from" label="From" />}
      loading={loading}
      noun="models"
      rows={rows}
    />
  );
}
