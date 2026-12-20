import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DuckDBInstance } from "@duckdb/node-api";
import { attach } from "@kanzo-tech/graphar";
import { rdf } from "@kanzo-tech/graphar/rdf";
import { initWriter, write } from "@kanzo-tech/graphar/write";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { EXTERNAL, formatOf, KIND, loadTriples, RDF_TYPE, RESOURCE, shexOf, splitOf, type Structure, structureOf, tablesOf } from "./import";

/**
 * The import against the engine it runs on: DuckDB (native here, WASM in the page — the same SQL),
 * and against graphar's own writer and reader, so what is checked is that the graph written reads
 * back as the triples that went in, give or take what the module's comment says it decides.
 */

const TTL = `
@prefix ex: <http://ex.org/> .
@prefix foaf: <http://xmlns.com/foaf/0.1/> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .

ex:ana a foaf:Person ; foaf:name "Ana" ; ex:age 34 ; ex:born "1990-02-01"^^xsd:date ;
  rdfs:label "Ana"@es , "Anna"@en ; foaf:knows ex:bo , ex:carla ; ex:worksFor ex:acme ; ex:homepage <http://ana.example/> .
ex:bo a foaf:Person ; foaf:name "Bo" ; ex:age "unknown" ; foaf:knows ex:ana .
ex:carla a foaf:Person , ex:Employee ; foaf:name "Carla" ; ex:worksFor ex:acme .
ex:dan a ex:Employee ; foaf:name "Dan" .
ex:acme a ex:Company ; foaf:name "Acme" ; ex:public true ; ex:derivedFrom ex:ana , ex:acme2 .
ex:acme2 a ex:Company ; foaf:name "Acme 2" .
ex:thing foaf:name "No class" ; ex:addr [ ex:city "Madrid" ] .
`;

const signal = new AbortController().signal;
let dir: string;
let cwd: string;
let engine: Awaited<ReturnType<typeof nodeEngine>>;

/** The engine the import and graphar take, over DuckDB's Node binding, its files under `dir`. */
async function nodeEngine() {
  const db = await DuckDBInstance.create(":memory:");
  const conn = await db.connect();
  return {
    async query(sql: string) {
      const r = await conn.runAndReadAll(sql);
      const names = r.columnNames();
      const rows = r.getRowObjectsJS() as Record<string, unknown>[];
      return { numRows: rows.length, getChild: (n: string) => (names.includes(n) ? { get: (i: number) => rows[i]?.[n] } : null) };
    },
    async registerFileBuffer(name: string, bytes: Uint8Array) {
      fs.writeFileSync(path.join(dir, name), bytes);
    },
    async copyFileToBuffer(name: string) {
      return new Uint8Array(fs.readFileSync(path.join(dir, name)));
    },
    async dropFiles(names: readonly string[]) {
      for (const n of names) fs.rmSync(path.join(dir, n), { force: true, recursive: true });
    },
  };
}

beforeAll(async () => {
  cwd = process.cwd();
  await initWriter(fs.readFileSync(path.join(cwd, "node_modules/@kanzo-tech/graphar/pkg/graphar_rdf_wasm_bg.wasm")));
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "rdf-import-"));
  // DuckDB reads and writes a bare name under the process's directory, as the page's engine does under its own.
  process.chdir(dir);
  engine = await nodeEngine();
});

afterAll(() => {
  process.chdir(cwd);
  fs.rmSync(dir, { recursive: true, force: true });
});

const typeOf = (s: Structure, label: string) => s.types.find((t) => t.label === label);

describe("an RDF import", () => {
  it("reads Turtle, N-Triples, N-Quads and TriG, by extension", () => {
    expect(["a.ttl", "a.NT", "a.nq", "a.trig?sig=1", "a.csv", "a.rdf"].map(formatOf)).toEqual([
      "text/turtle",
      "application/n-triples",
      "application/n-quads",
      "application/trig",
      undefined,
      undefined,
    ]);
  });

  it("makes a type per group of classes, a Resource of what has none, and an External of what is only linked to", async () => {
    await loadTriples(engine, "t1", [{ path: "rich.ttl", bytes: new TextEncoder().encode(TTL) }], signal);
    const s = await structureOf(engine, "t1", signal);
    expect(s.types.map((t) => [t.label, t.subjects])).toEqual([
      ["Company", 2],
      [EXTERNAL, 1],
      ["Person", 4],
      [RESOURCE, 2],
    ]);
    // Carla is a Person and an Employee: the two classes are one type, named by the more frequent.
    expect(typeOf(s, "Person")).toMatchObject({ class: "http://xmlns.com/foaf/0.1/Person", classes: ["http://xmlns.com/foaf/0.1/Person", "http://ex.org/Employee"] });
  });

  it("types a column by its datatype when every value reads as it, and as text when one does not", async () => {
    const s = await structureOf(engine, "t1", signal);
    const person = typeOf(s, "Person")!;
    const prop = (local: string) => person.properties.find((p) => p.iri.endsWith(local));
    expect(prop("born")).toMatchObject({ sql: "DATE", optional: true, many: false });
    expect(prop("age")).toMatchObject({ sql: "VARCHAR", datatype: "http://www.w3.org/2001/XMLSchema#string" });
    expect(prop("label")).toMatchObject({ sql: "STRUCT(value VARCHAR, lang VARCHAR)", many: true });
    expect(prop("name")).toMatchObject({ optional: false });
  });

  it("gives a predicate that reaches two types from one its own IRI for each but the most reached", () => {
    const edges = splitOf([
      { source: "Company", from: "http://ex.org/derivedFrom", destination: "Person", edges: 1 },
      { source: "Company", from: "http://ex.org/derivedFrom", destination: "Company", edges: 1 },
      { source: "Person", from: "http://ex.org/knows", destination: "Person", edges: 3 },
    ]);
    expect(edges.map((e) => e.iri)).toEqual(["http://ex.org/derivedFrom_to_Person", "http://ex.org/derivedFrom", "http://ex.org/knows"]);
  });

  it("is written by graphar, and reads back as the triples that went in", async () => {
    const loaded = await loadTriples(engine, "t2", [{ path: "rich.ttl", bytes: new TextEncoder().encode(TTL) }], signal);
    const s = await structureOf(engine, "t2", signal, { names: { Company: "Organisation" } });
    expect(typeOf(s, "Organisation")).toBeDefined();
    const out = path.join(dir, "graph");
    await write(
      engine,
      async (p, bytes) => {
        fs.mkdirSync(path.dirname(path.join(out, p)), { recursive: true });
        fs.writeFileSync(path.join(out, p), bytes);
      },
      { shapes: { syntax: "shexc", text: shexOf(s) }, tables: tablesOf(s, "t2") },
    );
    const graph = await attach(engine, "g", (ps) => ps.map((p) => path.join(out, p)), { entry: "graph.graph.yml" });
    const view = await rdf(graph);
    const triples = await engine.query(`SELECT count(*)::INTEGER AS n FROM (${view!.match().sql})`);
    const types = await engine.query(`SELECT count(*)::INTEGER AS n FROM (${view!.match().sql}) WHERE predicate = '${RDF_TYPE}'`);
    const kinds = await engine.query(`SELECT count(*)::INTEGER AS n FROM (${view!.match().sql}) WHERE predicate = '${KIND}'`);
    // Seven rdf:type triples go in; each classed vertex keeps one, its type's class (six), and the
    // four Persons keep every class they had in `kind` (five).
    expect(Number(types.getChild("n")!.get(0))).toBe(6);
    expect(Number(kinds.getChild("n")!.get(0))).toBe(5);
    expect(Number(triples.getChild("n")!.get(0))).toBe(loaded.triples - 7 + 6 + 5);
  });
});
