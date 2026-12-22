import { mount, type Mount } from "@fossil-lang/storage";
import type { Host } from "@fossil-lang/types";
import { write } from "@kanzo-tech/graphar/write";
import type { Engine } from "@kanzo-tech/mosaic/engine";

import type { Schemas } from "@/lib/api/client";
import { ClientError } from "@/lib/errors";
import { GRAPH_NAME } from "@/lib/fossil/attach";
import { closeAll, putInto, type Into } from "@/lib/fossil/run";

import { type Loaded, loadTriples, type RdfFile, shexOf, type Structure, structureOf, tablesOf } from "./import";

/**
 * keasy's door to an import (`./import.ts`): the files a graph's import names, read through the
 * connections they name under credentials vended for the run, loaded into the page's engine, and
 * written as GraphAr where a program's run writes it (`putInto`). *Import RDF* reads the same way
 * before anything is created, to show the person the structure (`readImport`).
 */

export type GraphImport = Schemas["GraphImport"];

/** `@connection/path`, split. */
function parts(reference: string): { connection: string; path: string } {
  const at = /^@([^/]+)\/(.+)$/.exec(reference);
  if (!at) throw new ClientError("graph/unreadable", "This import names a file it cannot find.", `${reference} is not @connection/path`);
  return { connection: at[1]!, path: at[2]! };
}

/** The bytes of each file `files` names (`@connection/path`), each connection mounted `read` until they are read. */
export async function readFiles(files: readonly string[], { host, engine, signal }: { host: Host; engine: Engine; signal: AbortSignal }): Promise<RdfFile[]> {
  const prefixes = await host.connections({ signal });
  const byConnection = new Map<string, string[]>();
  for (const file of files) {
    const { connection } = parts(file);
    byConnection.set(connection, [...(byConnection.get(connection) ?? []), file]);
  }
  const mounts: Mount[] = [];
  try {
    const read: RdfFile[] = [];
    for (const [connection, named] of byConnection) {
      const prefix = prefixes[connection];
      if (!prefix) throw new ClientError("graph/unreadable", "This import names a connection that does not exist.", `no connection ${connection}`);
      const m = await mount(engine, host, { connection }, "read", { signal });
      mounts.push(m);
      const locations = named.map((file) => `${prefix.replace(/\/?$/, "/")}${parts(file).path}`);
      const names = await m.files(locations);
      for (const [i, name] of names.entries()) {
        const answer = await engine.query(`SELECT content FROM read_blob('${name.replaceAll("'", "''")}')`, { signal });
        const content = answer.getChild("content")?.get(0);
        if (!(content instanceof Uint8Array)) throw new ClientError("graph/unreadable", "A file of this import could not be read.", `${named[i]} answered no content`);
        read.push({ path: named[i]!, bytes: content });
      }
    }
    return read;
  } finally {
    await closeAll(mounts);
  }
}

/** A table name of the engine's own for one import, so two never meet. */
let imports = 0;
const tableFor = () => `rdf_import_${++imports}`;

/** What reading an import found: its triples, and the graph they make. */
export interface Read extends Loaded {
  readonly structure: Structure;
}

/** Drop what an import left in the engine. */
async function dropTables(engine: Engine, table: string): Promise<void> {
  const signal = new AbortController().signal;
  for (const t of [table, `${table}_vt`, `${table}_class`]) {
    // eslint-disable-next-line no-restricted-syntax -- a table not made is not an error worth reporting
    await engine.query(`DROP TABLE IF EXISTS "${t}"`, { signal }).catch(() => undefined);
  }
}

/** Read `spec` and answer the structure it makes, writing nothing: what *Import RDF* shows before it imports. */
export async function readImport(spec: GraphImport, { host, engine, signal }: { host: Host; engine: Engine; signal: AbortSignal }): Promise<Read> {
  const table = tableFor();
  try {
    const loaded = await loadTriples(engine, table, await readFiles(spec.files, { host, engine, signal }), signal);
    return { ...loaded, structure: await structureOf(engine, table, signal, { names: spec.names ?? {} }) };
  } finally {
    await dropTables(engine, table);
  }
}

/**
 * Import `spec` into `into`, as a run of a program would be written: read, structured, and written as
 * GraphAr with its mapping and the ShEx it conforms to. Into memory, it answers the files by their
 * path in the graph.
 */
export async function importInto(
  spec: GraphImport,
  { host, engine, into, signal }: { host: Host; engine: Engine; into: Into; signal: AbortSignal },
): Promise<Map<string, Uint8Array>> {
  const table = tableFor();
  try {
    await loadTriples(engine, table, await readFiles(spec.files, { host, engine, signal }), signal);
    const structure = await structureOf(engine, table, signal, { names: spec.names ?? {} });
    const { put, files } = await putInto(host, into, signal);
    await write(engine, put, { shapes: { syntax: "shexc", text: shexOf(structure) }, tables: tablesOf(structure, table) }, { name: GRAPH_NAME, signal });
    return files;
  } finally {
    await dropTables(engine, table);
  }
}
