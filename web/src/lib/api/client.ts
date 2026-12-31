import { createApiClient } from "@keasy/api";
import { isProblem, Problem } from "@kanzo-tech/shared";
import { queryOptions } from "@tanstack/react-query";
import createQueryHooks from "openapi-react-query";

import { deadlineFetch } from "@/lib/deadline";
import { API } from "@/lib/routes";

import { sessionFetch } from "./session";

export { HttpError, retryable } from "@keasy/api";
export type { Inputs, RefusalCode, Schemas, paths } from "@keasy/api";
import type { Schemas } from "@keasy/api";
export { invalidate } from "./query-client";

/** Nothing came back from the forwarder or the server behind it within `ms`. */
function serverSilent(ms: number): Problem {
  return new Problem("server/silent", `Nothing came back for ${ms / 1000} s.`, { after: ms }, { title: "The server did not answer in time" });
}

/**
 * The one runtime client. `paths` is the interface: every call names a spec
 * path, and a non-2xx has already thrown a shared `Problem` by the time it returns.
 * Same origin: `/api/v1` is the web's forwarder, which sends the token the edge forwarded as the
 * bearer; a request whose session ended answers 401 from the edge, and waits for the person to sign
 * in again before it is sent again (`session.ts`). Each attempt is bounded here.
 */
export const http = createApiClient({ baseUrl: API, fetch: sessionFetch(deadlineFetch(serverSilent)) });

/** React Query bound to `http`; its keys are `[method, path, init]`. A read is named by its options. */
export const $api = createQueryHooks(http);

/** The workspace's external locations, the managed one among them: one read, whoever asks. */
export const locationsQuery = $api.queryOptions("get", "/v1/external-locations");

/**
 * Where graphs land: the managed storage, or `null` while the workspace has none — the server's
 * `graph/no-managed-storage`, an answer here rather than a failure. Under the same key as the plain
 * read, so `invalidate("/v1/managed-storage")` reaches it.
 */
export const managedStorageQuery = queryOptions({
  queryKey: ["get", "/v1/managed-storage"],
  queryFn: ({ signal }): Promise<Schemas["ManagedStorage"] | null> =>
    http.GET("/v1/managed-storage", { signal }).then(
      ({ data }) => data!,
      (refused: unknown) => {
        if (isProblem(refused) && refused.code === "graph/no-managed-storage") return null;
        throw refused;
      },
    ),
});
