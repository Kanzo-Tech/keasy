import { writer } from "@fossil-lang/storage";

import type { StorageConnection } from "@/lib/connections";
import { ClientError } from "@/lib/errors";
import { host } from "@/lib/fossil/host";

/**
 * Uploads, the way Databricks uploads to a volume: a source connection that accepts uploads is the
 * place files are put from a person's computer, straight from the browser to the store under a
 * credential vended to write it. Each person has a folder of their own there, *My files*, the default.
 */

/** The connections a person's files can be put in. */
export function uploadables(connections: readonly StorageConnection[]): StorageConnection[] {
  return connections.filter((c) => c.direction === "source" && c.uploads);
}

/** A person's own folder in an uploads connection, from their email: `bruno@acme.test` is `bruno/`. */
export function myFolder(email: string | undefined): string {
  const who = (email ?? "").split("@")[0]?.toLowerCase().replace(/[^a-z0-9._-]+/g, "-") ?? "";
  return who ? `${who}/` : "";
}

/** A folder as a path is written: no leading `/`, one trailing `/`, or empty for the top. */
export function folderOf(folder: string): string {
  const trimmed = folder.trim().replace(/^\/+|\/+$/g, "");
  return trimmed ? `${trimmed}/` : "";
}

/** `name` made free of `taken`, the way a desktop keeps both: `shop.ttl`, then `shop (1).ttl`. */
export function freeName(name: string, taken: ReadonlySet<string>): string {
  if (!taken.has(name)) return name;
  const dot = name.lastIndexOf(".");
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  for (let n = 1; ; n++) {
    const next = `${stem} (${n})${ext}`;
    if (!taken.has(next)) return next;
  }
}

export interface Destination {
  connection: string;
  /** Under the connection, as `folderOf` writes it. */
  folder: string;
}

/** How a file is named once it is in place: `@Uploads/bruno/shop.ttl`. */
export const referenceIn = ({ connection, folder }: Destination, name: string) => `@${connection}/${folder}${name}`;

/**
 * Put each of `files` in `to`, as `names` names it (a file's own name unless it was kept apart), one
 * after another, telling `onFile` as each lands. A file of the same name is replaced.
 */
export async function upload(
  to: Destination,
  files: readonly { file: File; name: string }[],
  { signal, onFile }: { signal?: AbortSignal; onFile?: (index: number, state: "uploading" | "done") => void } = {},
): Promise<string[]> {
  const into = await writer(host, { connection: to.connection }, { signal });
  const prefix = into.prefixes[0];
  if (into.prefixes.length !== 1 || !prefix) {
    throw new ClientError("storage/ambiguous-prefix", "Files cannot be uploaded here.", `${to.connection} was vended ${into.prefixes.length} prefixes, not one`);
  }
  const under = `${prefix.replace(/\/?$/, "/")}${to.folder}`;
  const placed: string[] = [];
  for (const [i, { file, name }] of files.entries()) {
    onFile?.(i, "uploading");
    await into.put(`${under}${name}`, new Uint8Array(await file.arrayBuffer()), { signal });
    onFile?.(i, "done");
    placed.push(referenceIn(to, name));
  }
  return placed;
}
