import { Parser, type Quad, type Term } from "n3";
import type { Tables } from "@kanzo-tech/graphar/write";

/**
 * **An RDF graph read as the tables GraphAr stores**, the producer *Import RDF* uses where a
 * program's `compile()` is the studio's. The files are parsed here (N3.js: Turtle, N-Triples,
 * N-Quads, TriG), loaded into the page's DuckDB as one table of triples, and read back by SQL:
 * the structure (a vertex type per group of classes, a column per literal predicate, an edge type
 * per source type, predicate and destination type), then a query per type that pivots its
 * subjects' triples into the typed columns `@kanzo-tech/graphar/write` takes, and the ShEx those
 * columns conform to. No row crosses back into JavaScript after the load.
 *
 * What GraphAr cannot hold as RDF has it is decided here, the same way every time, and said in the
 * structure so the person sees it before the graph is written:
 *
 * - **A subject with several classes** is one vertex: GraphAr keeps a vertex in one type. Classes
 *   that share a subject are one group, named by its most frequent class, whose shape fixes that
 *   class; every class a subject has is kept, as IRIs, in the column {@link KIND}.
 * - **A subject with no class** is a `Resource`.
 * - **An IRI or blank node that is linked to but never a subject** is an `External` vertex, with its
 *   IRI alone: nothing is dropped.
 * - **A predicate that reaches several types from one type** keeps its IRI for the destination it
 *   reaches most, and is written as `<predicate>_to_<Type>` for each other one: GraphAr's shapes
 *   give a predicate of a shape one destination shape (graphar-rdf alpha.9 refuses `@A OR @B`).
 *   The CPI demo did the same by hand (`cpi:derivedFrom`). *What would reverse it:* graphar-rdf
 *   placing a predicate whose value is one of several shapes; then every edge keeps its IRI.
 * - **A literal predicate** is a column typed by its datatype when every value reads as it; values
 *   of several datatypes, or one that does not read as its own, are text (`xsd:string`). Several
 *   values on one subject are a list, and a language-tagged text is GraphAr's `STRUCT(value, lang)`.
 *
 * Named graphs (N-Quads, TriG) are read into one graph; {@link Loaded.graphs} says how many there were.
 *
 * *What would reverse it:* a graph larger than the page's memory holds as one table of triples — then
 * the parse and the load move to a worker that streams batches in, and the SQL stays as it is.
 */

/** The engine as the import needs it: `@kanzo-tech/mosaic/engine`'s, structurally. */
export interface ImportEngine {
  query(sql: string, options: { readonly signal: AbortSignal }): Promise<{ readonly numRows: number; getChild(name: string): { get(index: number): unknown } | null }>;
  registerFileBuffer(name: string, bytes: Uint8Array): Promise<void>;
  dropFiles(names: readonly string[]): Promise<void>;
}

export const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const RDF_LANG_STRING = "http://www.w3.org/1999/02/22-rdf-syntax-ns#langString";
const XSD = "http://www.w3.org/2001/XMLSchema#";

/** The predicate of the column that keeps a vertex's classes when its group has more than one. */
export const KIND = "https://keasy.kanzo.tech/ns/import#kind";
/** The column of the class a type's shape fixes, its `rdf:type`: the writer checks every subject has it. */
const CLASS_COLUMN = "type";
/** Where the shapes the import writes are named. */
const SHAPES = "https://keasy.kanzo.tech/ns/import/shape#";

/** The type of a subject with no class, and of a node only ever linked to. */
export const RESOURCE = "Resource";
export const EXTERNAL = "External";

/** The RDF syntaxes the import reads, by the extension that names each. */
const FORMATS = {
  ttl: "text/turtle",
  nt: "application/n-triples",
  nq: "application/n-quads",
  trig: "application/trig",
} as const;

/** The syntax a file is read in, by its extension; `undefined` for one the import does not read. */
export function formatOf(path: string): (typeof FORMATS)[keyof typeof FORMATS] | undefined {
  const ext = /\.([a-z]+)$/i.exec(path.replace(/[?#].*$/, ""))?.[1]?.toLowerCase();
  return ext && ext in FORMATS ? FORMATS[ext as keyof typeof FORMATS] : undefined;
}

/** One RDF file, as its bytes. */
export interface RdfFile {
  readonly path: string;
  readonly bytes: Uint8Array;
}

/** What {@link loadTriples} loaded. */
export interface Loaded {
  readonly triples: number;
  /** The named graphs the files held besides the default one, read into it. */
  readonly graphs: number;
}

/** A term as the triples table holds it: an IRI as itself, a blank node as `_:` and a label unique to its file. */
function nodeOf(term: Term, file: number): string {
  return term.termType === "BlankNode" ? `_:f${file}_${term.value}` : term.value;
}

/**
 * Parses `files` and loads their triples into `table`, a table of the engine's: `s`, `p`, `o`, the
 * object's kind `k` (`I`, `B` or `L`), a literal's datatype `dt` and language `l`. A blank node is
 * named apart per file, as RDF's semantics have it. A file that does not parse rejects with N3's
 * error, naming the file and its line.
 *
 * The table is stored in the order of its subjects, and so are the two {@link structureOf} leaves
 * beside it: `@kanzo-tech/graphar/write` asks a type's query for a range of subjects at a time, and
 * on tables in that order the range reads only its own row groups. On UniProt's human proteome
 * (32.5 M triples) the writer takes 304 s at 640 MB instead of 720 s over the triples as loaded
 * (December 2026). *What would reverse it:* a writer that reads each type's rows once, whole.
 */
export async function loadTriples(engine: ImportEngine, table: string, files: readonly RdfFile[], signal: AbortSignal): Promise<Loaded> {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const lines: string[] = [];
  const graphs = new Set<string>();
  files.forEach((file, index) => {
    const format = formatOf(file.path);
    if (!format) throw new Error(`${file.path}: not a file the import reads (Turtle, N-Triples, N-Quads or TriG)`);
    let quads: Quad[];
    try {
      quads = new Parser({ format }).parse(decoder.decode(file.bytes));
    } catch (err) {
      throw new Error(`${file.path}: ${err instanceof Error ? err.message : String(err)}`);
    }
    for (const q of quads) {
      if (q.graph.termType !== "DefaultGraph") graphs.add(q.graph.value);
      const o = q.object;
      const literal = o.termType === "Literal";
      lines.push(
        JSON.stringify({
          s: nodeOf(q.subject, index),
          p: q.predicate.value,
          o: literal ? o.value : nodeOf(o, index),
          k: literal ? "L" : o.termType === "BlankNode" ? "B" : "I",
          dt: literal ? (o.language ? RDF_LANG_STRING : o.datatype.value) : null,
          l: literal && o.language ? o.language : null,
        }),
      );
    }
  });
  const name = `${table}.ndjson`;
  await engine.registerFileBuffer(name, encoder.encode(lines.join("\n")));
  try {
    await engine.query(
      `CREATE OR REPLACE TABLE ${ident(table)} AS SELECT DISTINCT * FROM read_json(${lit(name)}, format = 'newline_delimited', ` +
        `columns = {s: 'VARCHAR', p: 'VARCHAR', o: 'VARCHAR', k: 'VARCHAR', dt: 'VARCHAR', l: 'VARCHAR'}) ORDER BY s`,
      { signal },
    );
  } finally {
    await engine.dropFiles([name]);
  }
  const n = await engine.query(`SELECT count(*)::INTEGER AS n FROM ${ident(table)}`, { signal });
  return { triples: Number(n.getChild("n")?.get(0) ?? 0), graphs: graphs.size };
}

/** A literal predicate of a vertex type: a column. */
export interface Property {
  readonly iri: string;
  /** The column's name, unique in its type. */
  readonly name: string;
  /** The datatype every value is written as: its own when all of them read as it, else `xsd:string`. */
  readonly datatype: string;
  /** The column's DuckDB type, of one value. */
  readonly sql: string;
  /** Some subject has more than one value: the column is a list. */
  readonly many: boolean;
  /** Some subject has none. */
  readonly optional: boolean;
  /**
   * A tagged text's languages, in lower case: graphar (alpha.10) stores a column per language its
   * shape lists, and refuses a tagged text whose shape lists none.
   */
  readonly languages?: readonly string[];
  /** The subjects that have it. */
  readonly subjects: number;
}

/** A vertex type: a group of classes, `Resource` or `External`. */
export interface VertexType {
  /** Its name in the graph, unique: the shape's local name, and the label GraphAr stores it under. */
  readonly label: string;
  /** The class its shape fixes; none for `Resource` and `External`. */
  readonly class?: string;
  /** Every class of the group, most subjects first. More than one means the column {@link KIND}. */
  readonly classes: readonly string[];
  readonly subjects: number;
  readonly properties: readonly Property[];
}

/** An edge type: its source and destination types and its predicate. */
export interface EdgeType {
  readonly source: string;
  /** The predicate the graph writes: the data's own, or {@link EdgeType.from}'s split off (see {@link splitOf}). */
  readonly iri: string;
  /** The predicate the triples have. */
  readonly from: string;
  readonly destination: string;
  readonly edges: number;
}

/** What the triples are as a property graph, before it is written. */
export interface Structure {
  readonly types: readonly VertexType[];
  readonly edges: readonly EdgeType[];
}

/** The person's say over the structure: a type's name, by its default name. */
export interface Choices {
  readonly names?: Readonly<Record<string, string>>;
}

/** The last segment of an IRI, after its `#` or `/`. */
export function localName(iri: string): string {
  return /[^#/:]*$/.exec(iri)?.[0] || iri;
}

/** `raw` as a name GraphAr and ShEx both take: letters, digits and `_`, starting with a letter. */
function nameOf(raw: string, fallback: string): string {
  const cleaned = raw.normalize("NFKD").replace(/[^A-Za-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
  if (!cleaned) return fallback;
  return /^[A-Za-z]/.test(cleaned) ? cleaned : `${fallback}_${cleaned}`;
}

/** `base`, or `base2`, `base3`… : the first not in `taken`, which it joins. */
function unique(base: string, taken: Set<string>): string {
  let name = base;
  for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${base}${i}`;
  taken.add(name.toLowerCase());
  return name;
}

/** The DuckDB type a datatype reads as; text for every other. */
function sqlOf(datatype: string): string {
  if (!datatype.startsWith(XSD)) return "VARCHAR";
  switch (datatype.slice(XSD.length)) {
    case "integer":
    case "int":
    case "long":
    case "short":
    case "byte":
    case "nonNegativeInteger":
    case "positiveInteger":
    case "nonPositiveInteger":
    case "negativeInteger":
    case "unsignedInt":
    case "unsignedShort":
    case "unsignedByte":
      return "BIGINT";
    case "decimal":
    case "double":
    case "float":
      return "DOUBLE";
    case "boolean":
      return "BOOLEAN";
    case "date":
      return "DATE";
    case "dateTime":
      return "TIMESTAMP";
    default:
      return "VARCHAR";
  }
}

/** Rows of an answer as objects, for the few the structure reads. */
async function rows(engine: ImportEngine, sql: string, signal: AbortSignal, columns: readonly string[]): Promise<Record<string, unknown>[]> {
  const answer = await engine.query(sql, { signal });
  const out: Record<string, unknown>[] = [];
  for (let i = 0; i < answer.numRows; i++) out.push(Object.fromEntries(columns.map((c) => [c, answer.getChild(c)?.get(i)])));
  return out;
}

/** A DuckDB list or JS array as strings. */
function strings(value: unknown): string[] {
  if (value == null) return [];
  const items = Array.isArray(value) ? value : typeof (value as { toArray?: () => unknown[] }).toArray === "function" ? (value as { toArray: () => unknown[] }).toArray() : [...(value as Iterable<unknown>)];
  return items.map(String);
}

/**
 * The structure the triples in `table` imply (see the module's comment), with the person's
 * `choices` applied. Leaves two tables of its own beside `table`, which {@link tablesOf}'s queries
 * read: `<table>_vt`, each node and its vertex type, and `<table>_class`, each subject's classes.
 */
export async function structureOf(engine: ImportEngine, table: string, signal: AbortSignal, choices: Choices = {}): Promise<Structure> {
  const t = ident(table);
  const cls = ident(`${table}_class`);
  const vt = ident(`${table}_vt`);
  await engine.query(
    `CREATE OR REPLACE TABLE ${cls} AS SELECT s, list_sort(list(DISTINCT o)) AS cs FROM ${t} WHERE p = ${lit(RDF_TYPE)} AND k = 'I' GROUP BY s ORDER BY s`,
    { signal },
  );

  // The class sets, grouped: classes that share a subject are one type.
  const sets = await rows(engine, `SELECT cs, count(*)::INTEGER AS n FROM ${cls} GROUP BY cs`, signal, ["cs", "n"]);
  const parent = new Map<string, string>();
  const find = (c: string): string => {
    const p = parent.get(c) ?? c;
    if (p === c) return c;
    const root = find(p);
    parent.set(c, root);
    return root;
  };
  const perClass = new Map<string, number>();
  for (const { cs, n } of sets) {
    const classes = strings(cs);
    for (const c of classes) {
      if (!parent.has(c)) parent.set(c, c);
      perClass.set(c, (perClass.get(c) ?? 0) + Number(n));
    }
    for (const c of classes.slice(1)) parent.set(find(c), find(classes[0]!));
  }
  const groups = new Map<string, string[]>();
  for (const c of parent.keys()) groups.set(find(c), [...(groups.get(find(c)) ?? []), c]);

  const taken = new Set<string>(["subject"]);
  const labelOf = new Map<string, string>();
  const typeClasses = new Map<string, string[]>();
  const ordered = [...groups.values()]
    .map((g) => g.sort((a, b) => (perClass.get(b) ?? 0) - (perClass.get(a) ?? 0) || a.localeCompare(b)))
    .sort((a, b) => a[0]!.localeCompare(b[0]!));
  for (const group of ordered) {
    const fallback = nameOf(localName(group[0]!), "Type");
    const label = unique(nameOf(choices.names?.[fallback] ?? fallback, "Type"), taken);
    for (const c of group) labelOf.set(c, label);
    typeClasses.set(label, group);
  }
  const resource = unique(nameOf(choices.names?.[RESOURCE] ?? RESOURCE, RESOURCE), taken);
  const external = unique(nameOf(choices.names?.[EXTERNAL] ?? EXTERNAL, EXTERNAL), taken);

  const mapping = [...labelOf].map(([c, label]) => `(${lit(c)}, ${lit(label)})`).join(", ");
  const classed = mapping
    ? `SELECT c.s, m.type FROM ${cls} c JOIN (VALUES ${mapping}) m(class, type) ON m.class = c.cs[1]`
    : `SELECT NULL::VARCHAR AS s, NULL::VARCHAR AS type WHERE false`;
  await engine.query(
    `CREATE OR REPLACE TABLE ${vt} AS ` +
      `WITH classed AS (${classed}), ` +
      `subjects AS (SELECT DISTINCT s FROM ${t}) ` +
      `SELECT s, type FROM classed ` +
      `UNION ALL SELECT s, ${lit(resource)} FROM subjects WHERE s NOT IN (SELECT s FROM classed) ` +
      `UNION ALL SELECT DISTINCT o, ${lit(external)} FROM ${t} WHERE k <> 'L' AND p <> ${lit(RDF_TYPE)} AND o NOT IN (SELECT s FROM subjects) ORDER BY s`,
    { signal },
  );

  const counts = new Map(
    (await rows(engine, `SELECT type, count(*)::INTEGER AS n FROM ${vt} GROUP BY type`, signal, ["type", "n"])).map((r) => [String(r.type), Number(r.n)]),
  );

  // A column per literal predicate of a type: its datatypes, the most values one subject has, how
  // many subjects have it, and whether every value reads as its one datatype.
  const literals = await rows(
    engine,
    `WITH per AS (SELECT v.type, t.s, t.p, count(*) AS n, list(DISTINCT t.dt) AS dts FROM ${t} t JOIN ${vt} v USING (s) ` +
      `WHERE t.k = 'L' GROUP BY ALL) ` +
      `SELECT type, p, count(*)::INTEGER AS subjects, max(n)::INTEGER AS most, list_distinct(flatten(list(dts))) AS dts FROM per GROUP BY type, p ORDER BY type, p`,
    signal,
    ["type", "p", "subjects", "most", "dts"],
  );
  const properties = new Map<string, Property[]>();
  const columns = new Map<string, Set<string>>();
  for (const r of literals) {
    const type = String(r.type);
    const dts = strings(r.dts);
    let datatype = dts.length === 1 ? dts[0]! : `${XSD}string`;
    let sql = datatype === RDF_LANG_STRING ? "STRUCT(value VARCHAR, lang VARCHAR)" : sqlOf(datatype);
    if (sql !== "VARCHAR" && !sql.startsWith("STRUCT")) {
      const bad = await engine.query(
        `SELECT count(*)::INTEGER AS n FROM ${t} t JOIN ${vt} v USING (s) WHERE v.type = ${lit(type)} AND t.p = ${lit(String(r.p))} AND t.k = 'L' AND TRY_CAST(t.o AS ${sql}) IS NULL`,
        { signal },
      );
      if (Number(bad.getChild("n")?.get(0) ?? 0) > 0) {
        datatype = `${XSD}string`;
        sql = "VARCHAR";
      }
    }
    const languages =
      datatype === RDF_LANG_STRING
        ? strings(
            (
              await rows(
                engine,
                `SELECT list(DISTINCT lower(t.l) ORDER BY lower(t.l)) AS ls FROM ${t} t JOIN ${vt} v USING (s) WHERE v.type = ${lit(type)} AND t.p = ${lit(String(r.p))} AND t.k = 'L'`,
                signal,
                ["ls"],
              )
            )[0]?.ls,
          )
        : undefined;
    const names = columns.get(type) ?? columns.set(type, new Set(["subject", "kind", CLASS_COLUMN])).get(type)!;
    properties.set(type, [
      ...(properties.get(type) ?? []),
      {
        iri: String(r.p),
        name: unique(nameOf(localName(String(r.p)), "p"), names),
        datatype,
        sql,
        many: Number(r.most) > 1,
        optional: Number(r.subjects) < (counts.get(type) ?? 0),
        subjects: Number(r.subjects),
        ...(languages ? { languages } : {}),
      },
    ]);
  }

  const edges = (
    await rows(
      engine,
      `SELECT a.type AS source, t.p, b.type AS destination, count(*)::INTEGER AS n FROM ${t} t ` +
        `JOIN ${vt} a ON a.s = t.s JOIN ${vt} b ON b.s = t.o WHERE t.k <> 'L' AND t.p <> ${lit(RDF_TYPE)} GROUP BY ALL ORDER BY ALL`,
      signal,
      ["source", "p", "destination", "n"],
    )
  ).map((r) => ({ source: String(r.source), from: String(r.p), destination: String(r.destination), edges: Number(r.n) }));

  const types: VertexType[] = [...counts.keys()].sort().map((label) => {
    const classes = typeClasses.get(label) ?? [];
    return {
      label,
      ...(classes[0] ? { class: classes[0] } : {}),
      classes,
      subjects: counts.get(label) ?? 0,
      properties: properties.get(label) ?? [],
    };
  });
  return { types, edges: splitOf(edges) };
}

/**
 * Each edge type with the predicate it is written under: the data's for the destination a source
 * type's predicate reaches most, `<predicate>_to_<Type>` for every other destination.
 */
export function splitOf(edges: readonly Omit<EdgeType, "iri">[]): EdgeType[] {
  const most = new Map<string, Omit<EdgeType, "iri">>();
  for (const e of edges) {
    const key = `${e.source} ${e.from}`;
    const held = most.get(key);
    if (!held || e.edges > held.edges || (e.edges === held.edges && e.destination < held.destination)) most.set(key, e);
  }
  return edges.map((e) => ({ ...e, iri: most.get(`${e.source} ${e.from}`) === e ? e.from : `${e.from}_to_${e.destination}` }));
}

/** The value of one triple's object as the column's DuckDB type. */
function valueOf(p: Property): string {
  if (p.sql.startsWith("STRUCT")) return `{'value': t.o, 'lang': t.l}`;
  return p.sql === "VARCHAR" ? "t.o" : `TRY_CAST(t.o AS ${p.sql})`;
}

/**
 * The tables `structure` writes, as `@kanzo-tech/graphar/write` takes them: a query per vertex type
 * over `<table>` and the two tables {@link structureOf} left beside it, its subjects with a column
 * per property (and the classes in `kind` when the group has several), and a query per edge type,
 * its `(source, destination)` pairs.
 */
export function tablesOf(structure: Structure, table: string): Tables {
  const t = ident(table);
  const cls = ident(`${table}_class`);
  const vt = ident(`${table}_vt`);
  const nodes = structure.types.map((type) => {
    const kind = type.classes.length > 1;
    const cols = type.properties.map((p) => {
      const value = valueOf(p);
      const agg = p.many ? `list(${value} ORDER BY t.o)` : `min(${value})`;
      return `${agg} FILTER (WHERE t.p = ${lit(p.iri)} AND t.k = 'L') AS ${ident(p.name)}`;
    });
    if (type.class) cols.unshift(`${lit(type.class)} AS ${ident(CLASS_COLUMN)}`);
    if (kind) cols.push(`any_value(c.cs) AS kind`);
    const select = [`v.s AS subject`, ...cols].join(", ");
    const from = `${vt} v LEFT JOIN ${t} t ON t.s = v.s AND t.k = 'L'${kind ? ` LEFT JOIN ${cls} c ON c.s = v.s` : ""}`;
    return {
      schema: {
        label: type.label,
        properties: [
          ...(type.class ? [{ name: CLASS_COLUMN, iri: RDF_TYPE }] : []),
          ...type.properties.map((p) => ({ name: p.name, iri: p.iri })),
          ...(kind ? [{ name: "kind", iri: KIND }] : []),
        ],
      },
      query: { label: type.label, sql: `SELECT ${select} FROM ${from} WHERE v.type = ${lit(type.label)} GROUP BY v.s` },
    };
  });
  const edges = structure.edges.map((e) => ({
    schema: { source: e.source, destination: e.destination, iri: e.iri },
    query: {
      label: `${e.source}_${localName(e.iri)}_${e.destination}`,
      sql:
        `SELECT DISTINCT t.s AS source, t.o AS destination FROM ${t} t JOIN ${vt} a ON a.s = t.s AND a.type = ${lit(e.source)} ` +
        `JOIN ${vt} b ON b.s = t.o AND b.type = ${lit(e.destination)} WHERE t.p = ${lit(e.from)} AND t.k <> 'L'`,
    },
  }));
  return {
    schema: { nodes: nodes.map((n) => n.schema), edges: edges.map((e) => e.schema) },
    vertices: nodes.map((n) => n.query),
    edges: edges.map((e) => e.query),
  };
}

/** The ShEx `structure` conforms to: a shape per vertex type, named by its label. */
export function shexOf(structure: Structure): string {
  const out = [`PREFIX s: <${SHAPES}>`, `PREFIX xsd: <${XSD}>`, ""];
  for (const type of structure.types) {
    const constraints: string[] = [];
    if (type.class) constraints.push(`  a [<${type.class}>]`);
    for (const p of type.properties) constraints.push(`  <${p.iri}> ${p.datatype === RDF_LANG_STRING ? `[${(p.languages ?? []).map((l) => `@${l}`).join(" ")}]` : `<${p.datatype}>`} ${p.many ? (p.optional ? "*" : "+") : p.optional ? "?" : ""}`.trimEnd());
    if (type.classes.length > 1) constraints.push(`  <${KIND}> IRI +`);
    for (const e of structure.edges.filter((e) => e.source === type.label)) constraints.push(`  <${e.iri}> @s:${e.destination} *`);
    out.push(`s:${type.label} {`, constraints.join(" ;\n"), "}", "");
  }
  return out.join("\n").replace("PREFIX xsd:", "PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>\nPREFIX xsd:");
}

/** `name` as a DuckDB identifier. */
function ident(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

/** `value` as a DuckDB string literal. */
function lit(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}
