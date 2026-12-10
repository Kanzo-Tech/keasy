import { mount, writer, type Mount } from "@fossil-lang/storage";
import { FossilError, type Artefact, type Host } from "@fossil-lang/types";
import { open } from "@fossil-lang/wasm";
import type { Shapes } from "@kanzo-tech/graphar/rdf";
import { write, type Put, type Subject } from "@kanzo-tech/graphar/write";
import type { Engine } from "@kanzo-tech/mosaic/engine";
import { DataFactory, type Quad } from "n3";

import { ClientError } from "@/lib/errors";

import { GRAPH_NAME } from "./attach";

/**
 * keasy's one door to running a program — a graph's, written under its job, and the assistant's
 * preview, written into memory. fossil runs nothing: `program.artefact()` is one DuckDB query whose
 * rows are the program's triples `(s, type, p, o, datatype, lang)`, ordered by subject, `type` the
 * label of the shape each subject was made for. The page's engine runs it over the sources, read
 * under the credentials `mount` vends per connection, and `@kanzo-tech/graphar/write` writes the
 * triples as GraphAr through `put`: under the job, `@fossil-lang/storage`'s `writer` (the host never
 * signs a URL); into memory, a map the preview attaches from.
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

/** The rows of the artefact's query, read a batch at a time. */
const BATCH = 65_536;

/**
 * The shape document the graph is written against: the one the program names, else the ShEx written
 * for the types it declares. graphar reads ShEx in ShExC and SHACL in Turtle.
 */
export function shapesOf(artefact: Pick<Artefact, "shapes">): Shapes {
  const named = artefact.shapes.find((s) => !s.generated) ?? artefact.shapes.find((s) => s.language === "shex");
  if (!named) throw new ClientError("graph/unreadable", "This program has no shapes.", "artefact() answered no shape document");
  const syntax = named.language === "shacl" || named.location.endsWith(".ttl") ? "shacl" : "shexc";
  return { syntax, text: named.text };
}

/** A term of the artefact's rows as RDF/JS: a blank node is `_:label`, which no IRI is. */
const node = (value: string) => (value.startsWith("_:") ? DataFactory.blankNode(value.slice(2)) : DataFactory.namedNode(value));

/** An object: an IRI or blank node where the row has no datatype, else a literal of it, tagged where it has a language. */
function object(o: string, datatype: unknown, lang: unknown) {
  if (lang !== null && lang !== undefined && lang !== "") return DataFactory.literal(o, String(lang));
  if (datatype === null || datatype === undefined || datatype === "") return node(o);
  return DataFactory.literal(o, DataFactory.namedNode(String(datatype)));
}

/** Each run's table of rows, its own, so two runs on one engine never read each other's. */
let runs = 0;

/** A SQL string literal of `text`. */
const literal = (text: string) => `'${text.replaceAll("'", "''")}'`;

/**
 * The artefact's rows, a subject at a time, as `write` takes them — one vertex type at a time.
 *
 * **A type at a time, because a page's DuckDB has no disk.** The whole query held at once is every
 * triple of the graph in memory, and LDBC SNB's ran DuckDB-WASM out of it (`Out of Memory Error …
 * in-memory mode`). A subject is of one type, so its triples are all in that type's part, and the
 * query filtered by `type` keeps only that part: `type` is a constant in each branch of the query's
 * union, so DuckDB prunes the others before running them. The types come first, from the query itself.
 *
 * **A table, read a batch at a time.** Each type's part runs once, into a temporary table in the
 * query's own order, by subject, and is read from it by `rowid`, its insertion order: paging the query
 * itself would run it again for every batch, and `LIMIT … OFFSET` over a query promises no order
 * between runs. The table is dropped when its type ends, is abandoned, or fails.
 */
async function* subjectsOf(engine: Engine, sql: string, signal: AbortSignal | undefined): AsyncIterable<Subject> {
  const stop = signal ?? new AbortController().signal;
  const typed = await engine.query(`SELECT DISTINCT type FROM (${sql}) AS q ORDER BY type`, { signal: stop });
  const types = Array.from({ length: typed.numRows }, (_, i) => String(typed.getChild("type")?.get(i)));
  for (const type of types) {
    const table = `keasy_run_${++runs}`;
    await engine.query(`CREATE OR REPLACE TEMP TABLE ${table} AS SELECT s, type, p, o, datatype, lang FROM (${sql}) AS q WHERE type = ${literal(type)}`, { signal: stop });
    try {
      let current: { s: string; label: string; triples: Quad[] } | undefined;
      for (let from = 0; ; from += BATCH) {
        const answer = await engine.query(`SELECT s, type, p, o, datatype, lang FROM ${table} WHERE rowid >= ${from} AND rowid < ${from + BATCH} ORDER BY rowid`, { signal: stop });
        const [s, label, p, o, datatype, lang] = ["s", "type", "p", "o", "datatype", "lang"].map((c) => answer.getChild(c));
        for (let i = 0; i < answer.numRows; i++) {
          const subject = String(s?.get(i));
          if (current?.s !== subject) {
            if (current) yield { label: current.label, triples: current.triples };
            current = { s: subject, label: String(label?.get(i)), triples: [] };
          }
          current.triples.push(DataFactory.quad(node(subject), DataFactory.namedNode(String(p?.get(i))), object(String(o?.get(i)), datatype?.get(i), lang?.get(i))));
        }
        if (answer.numRows < BATCH) break;
      }
      if (current) yield { label: current.label, triples: current.triples };
    } finally {
      // A drop the run's own abort interrupts still answers nothing the person can act on: the table is temporary.
      // eslint-disable-next-line no-restricted-syntax -- the run's own outcome is what is reported
      await engine.query(`DROP TABLE IF EXISTS ${table}`, { signal: new AbortController().signal }).catch(() => undefined);
    }
  }
}

/**
 * Run `program` into `into` (see {@link Into}): its sources described, its artefact's query on `engine`, over the sources it
 * names, each connection mounted `read` for the run and given back after, and its triples written as
 * GraphAr. Into memory, it answers the files by their path in the graph.
 *
 * Rejects with fossil's `FossilError` — `run/does-not-compile`, a storage code — the writer's refusal
 * of a graph that breaks its shapes, or `signal`'s reason.
 */
export async function runInto(program: string, { host, engine, into, signal }: RunInto): Promise<Map<string, Uint8Array>> {
  const opened = await open(RUN_URI, { host, text: program, ...(signal ? { signal } : {}) });
  let artefact: Artefact;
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
    artefact = await opened.artefact();
  } catch (err) {
    await closeAll(mounts);
    throw err;
  } finally {
    opened.close();
  }
  const files = new Map<string, Uint8Array>();
  try {
    let put: Put;
    if (into === "memory") {
      put = async (path, bytes) => void files.set(path, bytes);
    } else {
      const job = await writer(host, into, { signal });
      if (job.prefixes.length !== 1) {
        throw new ClientError("storage/ambiguous-prefix", "This graph's storage is ambiguous.", `job ${into.job} was vended ${job.prefixes.length} prefixes, not one`);
      }
      const prefix = job.prefixes[0]!;
      put = (path, bytes, options) => job.put(`${prefix}${path}`, bytes, options);
    }
    await write(put, { rdf: { shapes: shapesOf(artefact), subjects: subjectsOf(engine, artefact.sql, signal) } }, { name: GRAPH_NAME, ...(signal ? { signal } : {}) });
  } finally {
    await closeAll(mounts);
  }
  return files;
}

/** Give every mount back. The run's own outcome is what is reported: a mount that also failed to close adds nothing the person can act on. */
async function closeAll(mounts: readonly Mount[]): Promise<void> {
  // eslint-disable-next-line no-restricted-syntax -- see above
  await Promise.all(mounts.map((m) => m.close().catch(() => undefined)));
}
