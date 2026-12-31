"use client";

import { useMemo, useState } from "react";
import { useRouter } from "@kanzo-tech/navigation/next";
import { Database } from "lucide-react";
import { MenuItem, SectionBody, SectionRoot, Tooltip, TooltipContent, TooltipTrigger, toast } from "@kanzo-tech/ui";
import { actionsColumn, type ColumnDef } from "@kanzo-tech/ui/table";
import { useSession } from "@kanzo-tech/auth";
import { BlockedMenuItem } from "@/components/blocked";
import { ConfirmDelete } from "@/components/confirm-delete";
import { createdByColumn, nameColumn } from "@/components/resource-columns";
import { ResourceList } from "@/components/resource-list";
import { LocationBadges } from "@/components/location-badges";
import { ValidationBadge } from "@/components/validation-badge";
import { $api, locationsQuery } from "@/lib/api/client";
import { type ExternalLocation, manageBlocked } from "@/lib/connections";
import { WORKSPACE_SETTINGS } from "@/lib/settings";
import { locationHref } from "@/lib/uploads";

const CHANGES = ["/v1/external-locations"] as const;

/**
 * External data: Unity Catalog's external locations, each a path in the organization's cloud over
 * the storage credential that reaches it. A program reads a location it holds READ FILES on as
 * `@name/…`, and files are uploaded into one it holds WRITE FILES on. Only an Owner creates one (Unity
 * Catalog's CREATE EXTERNAL LOCATION, a metastore admin's); the location's owner and an Owner test,
 * grant and delete it. The managed storage is one of them, set in Settings › General. A location is a
 * place and nothing more: what a file in it is — data or a vocabulary — its format says.
 */
export default function ExternalDataPage() {
  const owner = useSession().can("owner");
  const router = useRouter();
  const [deleting, setDeleting] = useState<ExternalLocation | null>(null);

  const { mutate: remove } = $api.useMutation("delete", "/v1/external-locations/{name}", {
    meta: {
      success: "Location deleted",
      failure: "Failed to delete the location",
      invalidates: CHANGES,
    },
  });
  const { mutate: test } = $api.useMutation("post", "/v1/external-locations/{name}/test", {
    meta: { failure: "Failed to test", invalidates: CHANGES },
    onSuccess: (report) => {
      const failed = report.results.some((c) => c.result === "fail");
      toast.create({
        title: failed ? "The test failed" : "The test passed",
        type: failed ? "error" : "success",
      });
    },
  });

  const columns = useMemo<ColumnDef<ExternalLocation>[]>(
    () => [
      nameColumn((l) => l.name),
      {
        id: "url",
        header: "URL",
        cell: ({ row }) => (
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="block max-w-32 truncate font-mono text-muted-foreground text-xs xl:max-w-80">
                {row.original.url}
              </span>
            </TooltipTrigger>
            <TooltipContent>{row.original.url}</TooltipContent>
          </Tooltip>
        ),
      },
      {
        id: "credential",
        header: "Credential",
        cell: ({ row }) => <span className="text-muted-foreground">{row.original.credential}</span>,
      },
      {
        id: "access",
        header: "Your access",
        cell: ({ row }) => <LocationBadges location={row.original} />,
      },
      {
        id: "status",
        header: "Status",
        cell: ({ row }) => <ValidationBadge report={row.original.validation} />,
      },
      createdByColumn(),
      actionsColumn<ExternalLocation>({
        label: (row) => `Actions for ${row.original.name}`,
        menu: (row) => (
          <>
            <BlockedMenuItem
              onSelect={() => test({ params: { path: { name: row.original.name } } })}
              reason={manageBlocked(row.original)}
              value="test"
            >
              Test
            </BlockedMenuItem>
            {row.original.managed ? (
              owner && (
                <MenuItem onSelect={() => router.push(`${WORKSPACE_SETTINGS}/general`)} value="storage">
                  Edit in Settings › General
                </MenuItem>
              )
            ) : (
              <BlockedMenuItem
                onSelect={() => setDeleting(row.original)}
                reason={manageBlocked(row.original)}
                value="delete"
                variant="destructive"
              >
                Delete
              </BlockedMenuItem>
            )}
          </>
        ),
      }),
    ],
    [owner, router, test],
  );

  return (
    <SectionRoot>
      <SectionBody className="overflow-hidden" scale="page">
        <ResourceList
          columns={columns}
          create={
            owner
              ? {
                  label: "Create external location",
                  href: "/external-data/new",
                }
              : undefined
          }
          empty={{
            icon: <Database />,
            title: "No external locations",
            description: owner
              ? "Create one over a storage credential to read your organization's files."
              : "A workspace owner adds the places in your organization's storage that graphs read.",
          }}
          href={(l) => locationHref(l.name)}
          noun="external locations"
          query={locationsQuery}
        />
        {/* No graph's record names the locations its program reads, so the warning cannot say which
            graphs read this one. The managed storage is not offered: the server refuses its delete. */}
        <ConfirmDelete
          description={(l) => `${l.name} and its permissions go. The files at ${l.url} stay there.`}
          onClose={() => setDeleting(null)}
          onDelete={(l) => remove({ params: { path: { name: l.name } } })}
          target={deleting}
          title="Delete this external location?"
        />
      </SectionBody>
    </SectionRoot>
  );
}
