# The graph keasy reads

Status: written against fossil 0.3.0-alpha.43, `@kanzo-tech/graphar` 0.1.0-alpha.9 and kanzo-ui
0.53, and run against them in keasy's tests; the end-to-end suite runs it against the dev stack.

A run is fossil's plan and graphar's writer. fossil runs nothing: `program.compile()` is the
program's `Plan`, a DuckDB query per vertex type (its subjects, a typed column per property) and per
edge type (source, destination), with the shape documents they conform to: the tables GraphAr
stores. `@kanzo-tech/graphar/write` runs them on the page's engine, over the sources read under the
credentials `mount` vends, and `COPY`s them in DuckDB as an Apache GraphAr graph — `graph.graph.yml`, its Parquet chunks, and beside them the
RML-Core mapping and the shape document the graph document names in its `extra_info`. Every file is
written through `@fossil-lang/storage`'s `writer`, under the credential vended for the graph's job:
the host never signs a URL.

## keasy composes; there is no reader package

Three small modules, each a composition of the packages' own doors:

- **`lib/fossil/run.ts`** — `runInto`: `open`, `describe` and `compile` (`@fossil-lang/wasm`), and
  `write(engine, put, { shapes, tables: plan })`. `put` is the job's `writer`, or a map in memory for the
  assistant's preview.
- **`lib/fossil/attach.ts`** — `mount` for the read credential of a job's prefix, then graphar's
  `attach` over the files that prefix holds, or over the buffers a run into memory answered
  (`attachFiles`). It answers graphar's `Graph`: the vertex and edge types with their counts and
  properties, and the reads as SQL (`vertex`, `links`, `values`, `match`).
- **`lib/fossil/graph.tsx`** — the `Graph` cached under the graph (`graphKey`), handed to the page's
  `MosaicProvider`, and `rdfQuery`: `rdf(graph)` from `@kanzo-tech/graphar/rdf`, read when something
  asks for RDF — the rules — and not before.

Everything that read the join graph (`@kanzo-tech/relations`, gone in kanzo-ui 0.51) reads the
`Graph`: the canvas (`GraphRoot graph`), the dashboards (a `Pattern` per dashboard, `byPattern`),
Ask (`useAskChat({ graph, engine })`) and the overview.

*What would reverse it:* a second host of the same composition — the graph viewer in another product —
then `runInto` and the attach become one call in fossil or graphar. Until there is one, a call that
has one caller is not a package.

## What the graph means as RDF is graphar's

GraphAr states a graph's tables and column types and has no word for a class, a predicate, a
datatype or a label. graphar-rdf writes those beside the graph — the mapping and the shapes — and
`rdf(graph)` reads them: each type's class and shape, each property's predicate, term type and
datatype, the labels the shape document gives, and `match`, the triples as SQL over the graph's own
views. keasy parses no mapping of its own. rudof is loaded for SHACL alone.

*What would reverse it:* a reading of RDF that graphar's does not give — a predicate the shapes do
not label, a term map it does not read — that a screen needs. Then it is added to graphar's `rdf`,
not read beside it here.

## The rules read the graph as triples, through graphar

The rules page validates a SHACL document over `"<graph>".triples`, a view of graphar's triples in the
seven columns rudof reads — `s_type, s_value, p, o_type, o_value, o_datatype, o_lang`, a term's kind
`I`, `B` or `L` and a blank node by its label — **made on each check** (`create or replace`, a query
and no data: DuckDB unfolds it when it is read) by `useRules` before rudof validates
(`rules-validation.ts`, `triplesFor`). The focus nodes are the subset's vertices by their `subject`
column, spelled the same way. A graph whose document names no mapping is a check that fails as
`graph/unreadable`; the graph page does not need it.

*What would reverse it:* a check slower than the same one over a stored table — measured on a graph of
the size of LDBC SNB — then the view becomes a table, made once per graph and dropped with it; or
rudof reading graphar's columns as they are, which makes the view a name.

## The overview asks no question of its own

The overview's vertex and edge tables are the `Graph`'s `vertexTypes` and `edgeTypes`, with their
counts and properties as the graph document and its chunks say them.

## An import writes the same graph with no program

*Import RDF* (`/graphs/new/import`) makes a graph from RDF files as they are — Turtle, N-Triples,
N-Quads, TriG — without a program: the graph keeps `import` (its files, `@connection/path`, and the
names the person gave its types) where a program's graph keeps `script`, one or the other
(`GraphImport`; the server stores it in `graph_imports`, beside the row, so the table was added
without remaking a database). A run imports again. `lib/rdf/import.ts` is the producer: the files
parsed with N3.js and loaded into the page's DuckDB as one table of triples, the structure read back
by SQL, and a query per type that pivots the triples into the typed columns graphar's `write` takes
— the call `runInto` makes, with the ShEx those columns conform to in place of a program's shapes.
What GraphAr cannot hold as RDF has it is decided there and shown before the import, and the module's
comment lists it: one type per group of classes, with every class kept in `kind`; `Resource` and
`External` for what has no class or is only linked to; a predicate that reaches two types from one
written under a second IRI for the type it reaches less.

*What would reverse it:* graphar-rdf placing a predicate whose value is one of several shapes
(`@A OR @B`), which takes the second IRI away; a graph too large for one table of triples in the
page, which moves the parse and load to a worker that streams batches in.
