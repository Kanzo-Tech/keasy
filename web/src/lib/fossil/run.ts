import { mount, writer, type Mount } from "@fossil-lang/storage";
import { FossilError, type Host, type Plan } from "@fossil-lang/types";
import { open } from "@fossil-lang/wasm";
import type { Shapes } from "@kanzo-tech/graphar/rdf";
import { write, type Put } from "@kanzo-tech/graphar/write";
import type { Engine } from "@kanzo-tech/mosaic/engine";

import { ClientError } from "@/lib/errors";

import { GRAPH_NAME } from "./attach";
import type { Program } from "./program";

/**
 * keasy's one door to running a program — a graph's, written under its job, and the assistant's
 * preview, written into memory. fossil runs nothing: `program.compile()` is the program's `Plan`, a
 * DuckDB query a vertex type (its subjects, a typed column a property) and an edge type (source,
 * destination), the tables GraphAr stores. `@kanzo-tech/graphar/write` runs them on the page's engine,
 * over the sources read under the credentials `mount` vends per connection, `COPY`s every chunk to
 * Parquet in DuckDB, and hands each file to `put`: under the job, `@fossil-lang/storage`'s `writer`
 * (the host never signs a URL); into memory, a map the preview attaches from.
 */

/** Where a run's graph goes: under a job, or into memory, a preview's. */
export type Into = { job: string } | "memory";

/** What a run is asked with. */
export interface RunInto {
  host: Host;
  engine: Engine;
  into: Into;
  signal?: AbortSignal;
}

/** The program `run.ts` opens: the key a run's diagnostics are about. */
const RUN_URI = "run.fossil";

/**
 * The shape document the graph is written against: the first the program names, in the syntax the
 * plan says it is written in — ShExC, ShExJ or SHACL, each one graphar reads.
 */
export function shapesOf(plan: Pick<Plan, "shapes">): Shapes {
  const named = plan.shapes.find((s) => s.syntax !== undefined);
  if (!named?.syntax) throw new ClientError("graph/unreadable", "This program has no shapes.", "compile() answered no shape document in a syntax it names");
  return { syntax: named.syntax, text: named.text };
}

/**
 * Run `program` — its text, with the documents keasy keeps beside it — into `into` (see {@link Into}): its sources described, its plan's tables written as GraphAr by `engine`, over
 * the sources it names, each connection mounted `read` for the run and given back after. Into memory, it
 * answers the files by their path in the graph.
 *
 * Rejects with fossil's `FossilError` — `run/does-not-compile`, a storage code — the writer's refusal
 * of a graph that breaks its shapes, or `signal`'s reason.
 */
export async function runInto(program: Program, { host, engine, into, signal }: RunInto): Promise<Map<string, Uint8Array>> {
  const opened = await open(RUN_URI, { host, text: program.script, documents: program.documents, ...(signal ? { signal } : {}) });
  let plan: Plan;
  const mounts: Mount[] = [];
  try {
    // Mounted first, so a store that refuses or does not answer fails the run as itself: `describe`
    // is the editor's and degrades a source it cannot read to no columns, which a run must not do.
    const read = await opened.inputs();
    const connections = [...new Set(read.flatMap((i) => (i.connection ? [i.connection] : [])))];
    for (const connection of connections) mounts.push(await mount(engine, host, { connection }, "read", { signal }));
    // The query reads each source by the columns the profile typed: one query a source, on this engine.
    const { undescribed } = await opened.describe({ engine, options: { depth: "types" }, ...(signal ? { signal } : {}) });
    if (undescribed[0]) throw FossilError.from(undescribed[0].problem);
    plan = await opened.compile();
  } catch (err) {
    await closeAll(mounts);
    throw err;
  } finally {
    opened.close();
  }
  try {
    const { put, files } = await putInto(host, into, signal);
    await write(engine, put, { shapes: shapesOf(plan), tables: plan }, { name: GRAPH_NAME, ...(signal ? { signal } : {}) });
    return files;
  } finally {
    await closeAll(mounts);
  }
}

/**
 * Where a run puts its graph's files: under the job, through `@fossil-lang/storage`'s `writer` (the
 * host never signs a URL), or into `files`, a map in memory a preview attaches from. A program's run
 * and an import's are written alike.
 */
export async function putInto(host: Host, into: Into, signal?: AbortSignal): Promise<{ put: Put; files: Map<string, Uint8Array> }> {
  const files = new Map<string, Uint8Array>();
  if (into === "memory") return { put: async (path, bytes) => void files.set(path, bytes), files };
  const job = await writer(host, into, { signal });
  if (job.prefixes.length !== 1) {
    throw new ClientError("storage/ambiguous-prefix", "This graph's storage is ambiguous.", `job ${into.job} was vended ${job.prefixes.length} prefixes, not one`);
  }
  const prefix = job.prefixes[0]!;
  return { put: (path, bytes, options) => job.put(`${prefix}${path}`, bytes, options), files };
}

/** Give every mount back. The run's own outcome is what is reported: a mount that also failed to close adds nothing the person can act on. */
export async function closeAll(mounts: readonly Mount[]): Promise<void> {
  // eslint-disable-next-line no-restricted-syntax -- see above
  await Promise.all(mounts.map((m) => m.close().catch(() => undefined)));
}
