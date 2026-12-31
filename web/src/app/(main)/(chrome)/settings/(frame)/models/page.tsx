"use client";

import { useMemo } from "react";
import { Badge, SectionBody, SectionRoot } from "@kanzo-tech/ui";
import type { ColumnDef } from "@kanzo-tech/ui/table";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Where } from "@/components/ai-where";
import { Boundary, Loading } from "@/components/boundary";
import { nameColumn } from "@/components/resource-columns";
import { ResourceTable } from "@/components/resource-list";
import { SettingsTitle } from "@/components/settings-frame";
import { $api, type Schemas } from "@/lib/api/client";
import { settled } from "@/lib/api/settled";
import { AI_PROVIDERS, providerOf } from "@/lib/ai";
import { useBranding } from "@/lib/branding-context";

type Connection = Schemas["AiConnectionView"];

const QUERY = $api.queryOptions("get", "/v1/ai/connections");

/**
 * **Your settings › Models** — what you can use in this workspace: its models, inherited with
 * nothing to set up, as GitHub Copilot and Cursor inherit the organization's. A model of your own,
 * used before them and by you alone (#230, *Members can use their own AI keys*), is not offered
 * yet: the server keeps no personal key, and an example row in its place would be invented data.
 * *What would reverse it:* the server's personal models — then they are rows here beside these,
 * with *From* telling them apart, and *Add your key* the create.
 */
export default function PersonalModelsPage() {
  const workspace = useBranding().name;
  return (
    <SectionRoot>
      <SettingsTitle description={`${workspace}'s models are yours to use, with nothing to set up.`} title="Models" />
      <SectionBody className="overflow-hidden" scale="page">
        <Boundary
          fallback={
            <Loading>
              <Models loading rows={[]} />
            </Loading>
          }
        >
          <Inherited />
        </Boundary>
      </SectionBody>
    </SectionRoot>
  );
}

function Inherited() {
  const { connections } = settled(useSuspenseQuery(QUERY));
  return <Models rows={connections} />;
}

function Models({ rows, loading }: { rows: Connection[]; loading?: boolean }) {
  const columns = useMemo<ColumnDef<Connection>[]>(
    () => [
      nameColumn((c) => c.name),
      { id: "provider", accessorFn: (c) => AI_PROVIDERS[providerOf(c.base_url)].label, header: "Provider" },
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
    ],
    [],
  );
  return <ResourceTable columns={columns} loading={loading} noun="models" rows={rows} />;
}
