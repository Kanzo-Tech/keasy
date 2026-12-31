import { writer } from "@fossil-lang/storage";

import type { Schemas } from "@/lib/api/client";
import { type ExternalLocation, reference } from "@/lib/connections";
import { ClientError } from "@/lib/errors";
import { host } from "@/lib/fossil/host";

/**
 * Uploads: an external location the caller holds WRITE FILES on is where files from a person's
 * computer are put, from its Files tab, straight from the browser to the store under a credential
 * vended to write it. The managed storage is not one: graphs write there, people do not.
 */

export const MAX_UPLOAD = 5 * 1024 ** 3;

/** The locations files can be uploaded to. */
export function uploadables(locations: readonly ExternalLocation[]): ExternalLocation[] {
  return locations.filter((l) => l.can.write_files && !l.read_only && !l.managed);
}

/** A location's page. */
export function locationHref(location: string): string {
  return `/external-data/${encodeURIComponent(location)}`;
}

/** A location's Files tab, open on `folder`. */
export function filesHref(location: string, folder = ""): string {
  const query = new URLSearchParams({ tab: "files", ...(folder ? { folder } : {}) });
  return `${locationHref(location)}?${query}`;
}

/** A folder as a path is written: no leading `/`, one trailing `/`, or empty for the top. */
export function folderOf(folder: string | null | undefined): string {
  const trimmed = (folder ?? "").trim().replace(/^\/+|\/+$/g, "");
  return trimmed ? `${trimmed}/` : "";
}

export interface Listed {
  /** Under `folder`: `shop.ttl`, or `2026/` for a folder. */
  name: string;
  /** Under the connection: `data/shop.ttl`, or `data/2026/`. */
  path: string;
  /** A file's bytes, or the sum of a folder's. */
  size: number;
  folder: boolean;
}

/** What lies directly in `folder` of `connection`, folders first, from its files listed under `folder`. */
export function listedIn(
  connection: { name: string; url: string },
  files: readonly Schemas["FileEntry"][],
  folder: string,
): Listed[] {
  const folders = new Map<string, Listed>();
  const listed: Listed[] = [];
  for (const file of files) {
    const path = reference(connection, file.path).slice(connection.name.length + 2);
    if (!path.startsWith(folder)) continue;
    const rest = path.slice(folder.length);
    const slash = rest.indexOf("/");
    if (slash < 0) {
      listed.push({ name: rest, path, size: file.size, folder: false });
      continue;
    }
    const name = rest.slice(0, slash + 1);
    const held = folders.get(name) ?? { name, path: `${folder}${name}`, size: 0, folder: true };
    held.size += file.size;
    folders.set(name, held);
  }
  const byName = (a: Listed, b: Listed) => a.name.localeCompare(b.name);
  return [...[...folders.values()].sort(byName), ...listed.sort(byName)];
}

/**
 * Put each of `files` in `folder` of `connection`, all at once, a file of the same name replaced.
 * Each settles on its own: what was refused is answered beside what landed.
 */
export async function upload(connection: string, folder: string, files: readonly File[], signal?: AbortSignal) {
  const into = await writer(host, { connection }, { signal });
  const prefix = into.prefixes[0];
  if (into.prefixes.length !== 1 || !prefix) {
    throw new ClientError("storage/ambiguous-prefix", "Files cannot be uploaded here.", `${connection} was vended ${into.prefixes.length} prefixes, not one`);
  }
  const under = `${prefix.replace(/\/?$/, "/")}${folder}`;
  return Promise.allSettled(files.map(async (file) => into.put(`${under}${file.name}`, new Uint8Array(await file.arrayBuffer()), { signal })));
}
