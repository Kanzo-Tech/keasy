import { referenceTo } from "@fossil-lang/types";

import type { Schemas } from "@/lib/api/client";

/** Unity Catalog's external location: a path in the workspace's cloud and the credential that reaches it. */
export type ExternalLocation = Schemas["ExternalLocationView"];

/** A validation report, read as one word. */
export function validationStatus(report?: Schemas["ValidationReport"] | null): "passed" | "failed" | "unchecked" {
  if (!report || report.results.every((c) => c.result === "skip")) return "unchecked";
  return report.results.some((c) => c.result === "fail") ? "failed" : "passed";
}

/**
 * A location as a program names it — fossil's connection, `@name/…` —, flat: what the editor, the
 * studio and the assistant read. `uploads`: the caller may write files into it.
 */
export interface StorageConnection {
  name: string;
  url: string;
  uploads: boolean;
}

/**
 * The locations a program may read from among `all`: those the caller holds READ FILES on, but the
 * managed storage. Graphs are written there, and a graph's output is read through the graph
 * (fossil's `job` scope), never as a source — as a connection that wrote graphs was never one.
 */
export function storageConnections(all: readonly ExternalLocation[]): StorageConnection[] {
  return all
    .filter((l) => l.can.read_files && !l.managed)
    .map((l) => ({ name: l.name, url: l.url, uploads: l.can.write_files && !l.read_only }));
}

/**
 * What a program writes for a file listed in `connection` — its key in the bucket — through that
 * connection: fossil's `referenceTo` over the file's URL, `@name/` and the key past the prefix.
 */
export function reference(connection: Pick<StorageConnection, "name" | "url">, key: string): string {
  const bucket = connection.url.replace(/^([a-z][a-z0-9+.-]*:\/\/[^/]*).*$/i, "$1");
  return referenceTo(`${bucket}/${key}`, { [connection.name]: connection.url });
}

/**
 * Why changing, testing, granting or deleting `location` is denied the caller, or undefined when it
 * is not: Unity Catalog's MANAGE, its owner's and an Owner's. Shown disabled with this, not hidden.
 */
export function manageBlocked(location: Pick<ExternalLocation, "can" | "owner">): string | undefined {
  if (location.can.manage) return undefined;
  if (location.owner.id === "workspace") return "The workspace owns this location: only a workspace owner can change it";
  return `Only its owner (${location.owner.name}) or a workspace owner can change this location`;
}

/** Whom a grant on a location is to, as a person reads it: the name the workspace last saw them by. */
export function granteeName(grantee: Schemas["Grantee"]): string {
  return grantee.kind === "members" ? "Workspace members" : grantee.display_name || grantee.id;
}
