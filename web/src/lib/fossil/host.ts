import "client-only";

import type { Access, Host, Scope, StorageCredential } from "@fossil-lang/types";

import { http, locationsQuery } from "@/lib/api/client";
import { storageConnections } from "@/lib/connections";
import { queryClient } from "@/lib/api/query-client";

/**
 * keasy as fossil's `Host` — the editor's, a graph run's and a graph's alike.
 * Fossil decides what a program reads and expands every `@name/…` into a
 * location; keasy hands over the prefixes of the external locations the caller may read and, for a scope,
 * a credential scoped to its prefix for an hour. Fossil reaches the store with
 * it and renews it before it expires; keasy never signs a URL.
 *
 * The editor asks for the map on every check, so it reads the connection list
 * through the query cache under `/v1/external-locations`: `invalidate("/v1/external-locations")`
 * after adding or deleting one drops it.
 */
/**
 * How long the connection map answers every check before it is asked again: the editor checks on
 * every pause in typing, and a connection added in another tab appears within a minute. This tab's
 * own `invalidate` drops it at once.
 */
const CONNECTIONS_FRESH_MS = 60_000;

export const host: Host = {
  // The map is the query cache's, shared by every check, so fossil's `signal` does not reach its
  // request: fossil stops waiting on its own, and the request finishes into the cache.
  connections: async () => {
    const locations = await queryClient.fetchQuery({ ...locationsQuery, staleTime: CONNECTIONS_FRESH_MS });
    return Object.fromEntries(storageConnections(locations).map((c) => [c.name, c.url]));
  },
  // fossil's scope and access are the request, verbatim: one door, whatever is asked.
  credentials: async (scope: Scope, access: Access, { signal }): Promise<StorageCredential[]> =>
    (await http.POST("/v1/storage-credentials", { body: { scope, access }, signal })).data!.storage_credentials,
};
