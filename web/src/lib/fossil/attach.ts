import { mount } from "@fossil-lang/storage";
import type { Host } from "@fossil-lang/types";
import { attach, GraphArError, type Graph } from "@kanzo-tech/graphar";
import type { Engine } from "@kanzo-tech/mosaic/engine";

import { ClientError } from "@/lib/errors";

/**
 * How keasy attaches a graph: an Apache GraphAr graph `@kanzo-tech/graphar/write` wrote
 * (`lib/fossil/run.ts`), read by `@kanzo-tech/graphar`'s `attach` over the files the host reaches —
 * the job's prefix, under the credential `mount` vends, or the preview's bytes in memory. What it
 * means as RDF is `rdf(graph)` (`@kanzo-tech/graphar/rdf`), from the mapping the writer named in the
 * graph document's `extra_info`.
 */
export const GRAPH_NAME = "graph";
export const GRAPH_ENTRY = `${GRAPH_NAME}.graph.yml`;

/** A user-defined type has no storage in GraphAr: graphar-rdf's `langString` is two strings, as DuckDB spells them. */
const USER_TYPES = { langString: "STRUCT(value VARCHAR, lang VARCHAR)" } as const;

interface Where {
  /** What SQL calls each file of the graph, handed paths relative to the graph document. */
  resolve: (paths: readonly string[]) => Promise<string[]>;
  /** What attaching took besides the catalog. */
  release: () => Promise<void>;
}

/**
 * Attach a graph that `where` reaches, under `name`: graphar's `Graph`, whose `detach` gives back
 * the catalog and then what `where` took. What the attach made is given back when it fails.
 */
async function attached(engine: Engine, name: string, where: Where, signal: AbortSignal | undefined): Promise<Graph> {
  let graph: Graph;
  try {
    graph = await attach(engine, name, where.resolve, { entry: GRAPH_ENTRY, signal, userTypes: USER_TYPES });
  } catch (failure) {
    // eslint-disable-next-line no-restricted-syntax -- the attach's own failure is the one thrown below; a release that also failed adds nothing the person can act on
    await where.release().catch(() => undefined);
    // GraphAr's refusal is its own grammar (`unreadable`, `invalid`); the screen speaks `area/kind`.
    // A graph written before graphs were GraphAr (`fossil.graph.yml`) lands here too, and is not
    // converted: it is run again. What would reverse it: graphs nobody can run again whose data is needed.
    if (failure instanceof GraphArError) {
      throw new ClientError("graph/unreadable", "This graph's files cannot be read.", failure.message, { cause: failure });
    }
    throw failure;
  }
  let released = false;
  const detach = async () => {
    if (released) return;
    released = true;
    await graph.detach();
    await where.release();
  };
  return { ...graph, detach, [Symbol.asyncDispose]: detach };
}

/**
 * A job's graph, under the credential the host vends `read` on for it — the one prefix its output is
 * under, kept fresh by `mount` until the attachment is given back.
 *
 * @throws {ClientError} `storage/ambiguous-prefix` for a job vended more than one prefix, `graph/unreadable` for a graph whose files do not read as GraphAr — one
 *   built before keasy wrote it, above all.
 */
export async function attachJob(job: string, { engine, host, signal }: { engine: Engine; host: Host; signal?: AbortSignal }): Promise<Graph> {
  const mounted = await mount(engine, host, { job }, "read", { signal });
  if (mounted.prefixes.length !== 1) {
    // eslint-disable-next-line no-restricted-syntax -- the ambiguity is the failure thrown below; a close that also failed adds nothing the person can act on
    await mounted.close().catch(() => undefined);
    throw new ClientError("storage/ambiguous-prefix", "This graph's storage is ambiguous.", `job ${job} was vended ${mounted.prefixes.length} prefixes, not one`);
  }
  const prefix = mounted.prefixes[0]!;
  const resolve = (paths: readonly string[]) => mounted.files(paths.map((path) => `${prefix}${path}`));
  return attached(
    engine,
    job,
    {
      resolve,
      release: () => mounted.close(),
    },
    signal,
  );
}

/** How many graphs from memory have been attached in this realm: each takes a prefix of its own. */
let fromMemory = 0;

/**
 * The files a preview wrote into memory (`lib/fossil/run.ts`), by their path in the graph, registered with the engine under a prefix of this attachment's
 * own, so a second attach under the same name does not take the files of the one it replaces; giving
 * the attachment back drops them. The engine copies the bytes.
 */
export async function attachFiles(
  name: string,
  { engine, files, signal }: { engine: Engine; files: ReadonlyMap<string, Uint8Array>; signal?: AbortSignal },
): Promise<Graph> {
  const base = `fossil-memory/${++fromMemory}/`;
  const registered: string[] = [];
  return attached(
    engine,
    name,
    {
      resolve: async (paths) => {
        const names: string[] = [];
        for (const path of paths) {
          const bytes = files.get(path);
          if (bytes === undefined) throw new Error(`The preview wrote no ${path}`);
          const file = `${base}${path}`;
          if (!registered.includes(file)) {
            await engine.registerFileBuffer(file, bytes);
            registered.push(file);
          }
          names.push(file);
        }
        return names;
      },
      release: () => engine.dropFiles(registered.splice(0)),
    },
    signal,
  );
}
