"use client";

import { useMemo, useState } from "react";
import { KeyRound } from "lucide-react";
import { MenuItem, SectionBody, SectionRoot, toast } from "@kanzo-tech/ui";
import { actionsColumn, type ColumnDef, DataTableFacetFilter, facetFilterFn } from "@kanzo-tech/ui/table";
import { ConfirmDelete } from "@/components/confirm-delete";
import { createdByColumn, nameColumn } from "@/components/resource-columns";
import { ResourceList } from "@/components/resource-list";
import { SettingsTitle } from "@/components/settings-frame";
import { ValidationBadge } from "@/components/validation-badge";
import { $api } from "@/lib/api/client";
import { useBranding } from "@/lib/branding-context";
import { CLOUDS, type Credential, credentialIdentity } from "@/lib/credentials";
import { WORKSPACE_SETTINGS } from "@/lib/settings";
import { counted } from "@/lib/ui/format";

const CHANGES = ["/v1/credentials"] as const;

/**
 * **Settings › Security › Credentials** — Unity Catalog's storage credentials: each a cloud identity
 * the workspace trusts and keasy assumes, with no path (an external location gives that) and no key
 * (the cloud lets keasy in, federated). An Owner's, as a GitHub organization's secrets are its
 * admins'; a Member reaches data through the external locations that name one. One that a location
 * names is not offered Delete: the server refuses it (`resource/in-use`).
 */
export default function CredentialsPage() {
  const workspace = useBranding().name;
  const [deleting, setDeleting] = useState<Credential | null>(null);
  const { mutate: remove } = $api.useMutation("delete", "/v1/credentials/{name}", {
    meta: {
      success: "Credential deleted",
      failure: "Failed to delete the credential",
      invalidates: CHANGES,
    },
  });
  const { mutate: validate } = $api.useMutation("post", "/v1/credentials/{name}/validate", {
    meta: { failure: "Failed to validate", invalidates: CHANGES },
    onSuccess: (report) => {
      const failed = report.results.some((c) => c.result === "fail");
      toast.create({
        title: failed ? "Validation failed" : "Validation passed",
        type: failed ? "error" : "success",
      });
    },
  });

  const columns = useMemo<ColumnDef<Credential>[]>(
    () => [
      nameColumn((c) => c.name),
      {
        id: "cloud",
        accessorFn: (c) => CLOUDS[c.cloud].label,
        header: "Cloud",
        filterFn: facetFilterFn,
      },
      {
        id: "identity",
        header: "Identity",
        cell: ({ row }) => (
          <span className="block max-w-72 truncate font-mono text-muted-foreground text-xs">
            {credentialIdentity(row.original)}
          </span>
        ),
      },
      {
        id: "used",
        header: "Used by",
        cell: ({ row }) => (
          <span className="text-muted-foreground">
            {row.original.used_by ? counted(row.original.used_by, "location") : "—"}
          </span>
        ),
      },
      {
        id: "status",
        header: "Status",
        cell: ({ row }) => <ValidationBadge report={row.original.validation} />,
      },
      createdByColumn(),
      actionsColumn<Credential>({
        label: (row) => `Actions for ${row.original.name}`,
        menu: (row) => (
          <>
            <MenuItem onSelect={() => validate({ params: { path: { name: row.original.name } } })} value="validate">
              Validate
            </MenuItem>
            <MenuItem
              disabled={row.original.used_by > 0}
              onSelect={() => setDeleting(row.original)}
              value="delete"
              variant="destructive"
            >
              Delete
            </MenuItem>
          </>
        ),
      }),
    ],
    [validate],
  );

  return (
    <SectionRoot>
      <SettingsTitle
        description={`The cloud identities ${workspace} trusts and keasy assumes. External locations name one. Nothing is stored: keasy is let in by ${workspace}'s cloud, not by a key.`}
        title="Credentials"
      />
      <SectionBody className="overflow-hidden" scale="page">
        <ResourceList
          columns={columns}
          create={{
            label: "Create credential",
            href: `${WORKSPACE_SETTINGS}/credentials/new`,
          }}
          empty={{
            icon: <KeyRound />,
            title: "No credentials",
            description: "Create one for each cloud identity keasy reaches your storage as.",
          }}
          filters={<DataTableFacetFilter column="cloud" label="Cloud" />}
          noun="credentials"
          query={$api.queryOptions("get", "/v1/credentials")}
        />
        <ConfirmDelete
          description={(c) => `${c.name} goes. Nothing changes in ${CLOUDS[c.cloud].label}: the identity stays there.`}
          onClose={() => setDeleting(null)}
          onDelete={(c) => remove({ params: { path: { name: c.name } } })}
          target={deleting}
          title="Delete this credential?"
        />
      </SectionBody>
    </SectionRoot>
  );
}
