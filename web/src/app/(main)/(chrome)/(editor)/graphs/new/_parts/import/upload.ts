import { writer } from "@fossil-lang/storage";

import type { StorageConnection } from "@/lib/connections";
import { ClientError } from "@/lib/errors";
import { host } from "@/lib/fossil/host";
import { formatOf } from "@/lib/rdf/import";

/** The source a file dropped from the desktop lands in — the first that accepts uploads — if any. */
export function uploadsOf(connections: readonly StorageConnection[]): StorageConnection | undefined {
  return connections.find((c) => c.direction === "source" && c.uploads);
}

/** The files of `dropped` an import reads, and those it does not. */
export function rdfOf(dropped: readonly File[]): { rdf: File[]; other: File[] } {
  const rdf = dropped.filter((f) => formatOf(f.name));
  return { rdf, other: dropped.filter((f) => !rdf.includes(f)) };
}

/**
 * Put `files` in `source`, straight from the browser to the store under a credential vended to write
 * it, and answer each as the import names it: `@Uploads/shop.ttl`. A file of the same name is replaced.
 */
export async function upload(source: string, files: readonly File[], signal?: AbortSignal): Promise<string[]> {
  const into = await writer(host, { connection: source }, { signal });
  const prefix = into.prefixes[0];
  if (into.prefixes.length !== 1 || !prefix) {
    throw new ClientError("storage/ambiguous-prefix", "Files cannot be uploaded here.", `${source} was vended ${into.prefixes.length} prefixes, not one`);
  }
  const under = prefix.replace(/\/?$/, "/");
  return Promise.all(
    files.map(async (file) => {
      await into.put(`${under}${file.name}`, new Uint8Array(await file.arrayBuffer()), { signal });
      return `@${source}/${file.name}`;
    }),
  );
}
