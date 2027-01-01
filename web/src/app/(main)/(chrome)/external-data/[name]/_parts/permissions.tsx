"use client";

import { useMemo } from "react";
import { Users } from "lucide-react";
import { Switch } from "@kanzo-tech/ui";
import type { ColumnDef } from "@kanzo-tech/ui/table";
import { ResourceTable } from "@/components/resource-list";
import { $api, type Schemas } from "@/lib/api/client";
import { settled } from "@/lib/api/settled";
import { type ExternalLocation, granteeName } from "@/lib/connections";

type Assignment = Schemas["PrivilegeAssignment"];
type Privilege = Schemas["Privilege"];

const MEMBERS = { kind: "members" } as const;

/**
 * A location's Permissions tab: Unity Catalog's grants on it, READ FILES and WRITE FILES, to the
 * workspace's Members or to one person, each a switch. Members are always a row, granted or not, as
 * the one principal every workspace has; an Owner holds both and is not listed. WRITE FILES on a
 * read-only location is refused by the server, so its switch is off and disabled.
 *
 * *What would reverse it:* the members API in keasy (kanzo-ui's), which is what adding a person by
 * name needs; until then a person's row is the grant the server already holds, by the name it last saw.
 */
export function PermissionsTab({ location }: { location: ExternalLocation }) {
  const path = { params: { path: { name: location.name } } };
  const granted = settled($api.useSuspenseQuery("get", "/v1/external-locations/{name}/permissions", path));
  const change = $api.useMutation("patch", "/v1/external-locations/{name}/permissions", {
    meta: {
      failure: "Failed to change the permissions",
      invalidates: ["/v1/external-locations/{name}/permissions", "/v1/external-locations"],
    },
  });

  const rows = useMemo<Assignment[]>(() => {
    const listed = granted.privilege_assignments;
    return listed.some((a) => a.principal.kind === "members")
      ? listed
      : [{ principal: MEMBERS, privileges: [] }, ...listed];
  }, [granted]);

  const columns = useMemo<ColumnDef<Assignment>[]>(() => {
    const toggle = (
      privilege: Privilege,
      label: string,
      disabled?: (a: Assignment) => boolean,
    ): ColumnDef<Assignment> => ({
      id: privilege,
      header: label,
      cell: ({ row }) => {
        const { principal, privileges } = row.original;
        return (
          <Switch
            aria-label={`${label} for ${granteeName(principal)}`}
            checked={privileges.includes(privilege)}
            disabled={change.isPending || disabled?.(row.original)}
            onCheckedChange={({ checked }) =>
              change.mutate({
                ...path,
                body: {
                  changes: [
                    {
                      // The name is the server's to keep, never sent back.
                      principal: principal.kind === "members" ? MEMBERS : { kind: "person", id: principal.id },
                      ...(checked ? { add: [privilege] } : { remove: [privilege] }),
                    },
                  ],
                },
              })
            }
          />
        );
      },
    });
    return [
      {
        id: "name",
        accessorFn: (a) => granteeName(a.principal),
        header: "Who",
        cell: ({ getValue }) => <span className="font-medium">{getValue<string>()}</span>,
      },
      toggle("read_files", "Read files"),
      toggle("write_files", "Write files", () => location.read_only),
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `path` is `location.name`'s
  }, [change.isPending, change.mutate, location.name, location.read_only]);

  return (
    <ResourceTable
      columns={columns}
      empty={{ icon: <Users />, title: "Nobody has access", description: "Only Owners reach this location." }}
      noun="people"
      rows={rows}
    />
  );
}
