"use client";

import { useMemo } from "react";
import { Badge, MenuItem, SectionBody, SectionRoot } from "@kanzo-tech/ui";
import { actionsColumn, type ColumnDef, DataTableFacetFilter, facetFilterFn } from "@kanzo-tech/ui/table";
import { createdByColumn, nameColumn } from "@/components/resource-columns";
import { ResourceTable } from "@/components/resource-list";
import { Pending, SettingsTitle } from "@/components/settings-frame";
import { useBranding } from "@/lib/branding-context";
import { CLOUDS, credentialIdentity } from "@/lib/credentials";
import { CREDENTIALS, type Credential } from "@/lib/pending";
import { WORKSPACE_SETTINGS } from "@/lib/settings";
import { counted } from "@/lib/ui/format";

/**
 * **Settings › Security › Credentials** — Unity Catalog's storage credentials: each a cloud identity
 * the workspace trusts and keasy assumes, with no path (an external location gives that) and no key
 * (the cloud lets keasy in, federated). An Owner's, as a GitHub organization's secrets are its
 * admins'; a Member reaches data through the external locations that name one.
 */
export default function CredentialsPage() {
  const workspace = useBranding().name;
  const columns = useMemo<ColumnDef<Credential>[]>(
    () => [
      nameColumn((c) => c.name),
      { id: "cloud", accessorFn: (c) => CLOUDS[c.cloud].label, header: "Cloud", filterFn: facetFilterFn },
      {
        id: "identity",
        header: "Identity",
        cell: ({ row }) => <span className="block max-w-72 truncate font-mono text-muted-foreground text-xs">{credentialIdentity(row.original)}</span>,
      },
      {
        id: "used",
        header: "Used by",
        cell: ({ row }) => <span className="text-muted-foreground">{row.original.used_by ? counted(row.original.used_by, "location") : "—"}</span>,
      },
      {
        id: "status",
        header: "Status",
        cell: ({ row }) =>
          row.original.validation === "passed" ? <Badge variant="success">Passed</Badge> : <Badge variant="destructive">Failed</Badge>,
      },
      createdByColumn(),
      actionsColumn<Credential>({
        label: (row) => `Actions for ${row.original.name}`,
        menu: (row) => (
          <>
            <MenuItem value="validate">Validate</MenuItem>
            <MenuItem disabled={row.original.used_by > 0} value="delete" variant="destructive">
              Delete
            </MenuItem>
          </>
        ),
      }),
    ],
    [],
  );

  return (
    <SectionRoot>
      <SettingsTitle
        actions={<Pending issue="the storage API" />}
        description={`The cloud identities ${workspace} trusts and keasy assumes. External locations name one. Nothing is stored: keasy is let in by ${workspace}'s cloud, not by a key.`}
        title="Credentials"
      />
      <SectionBody className="overflow-hidden" scale="page">
        <ResourceTable
          columns={columns}
          create={{ label: "Create credential", href: `${WORKSPACE_SETTINGS}/credentials/new` }}
          filters={<DataTableFacetFilter column="cloud" label="Cloud" />}
          noun="credentials"
          rows={CREDENTIALS}
        />
      </SectionBody>
    </SectionRoot>
  );
}
