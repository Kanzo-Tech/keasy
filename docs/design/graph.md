# The graph keasy reads

Status: written against fossil 0.3.0-alpha.35, `@kanzo-tech/graphar` 0.1.0-alpha.4 and kanzo-ui
0.51, and run against them in keasy's tests; the end-to-end suite runs it against the dev stack.

A run is fossil's artefact and graphar's writer. fossil runs nothing: `program.artefact()` is one
DuckDB query whose rows are the program's triples `(s, type, p, o, datatype, lang)`, ordered by
subject, with the shape documents they conform to. keasy runs the query on the page's engine, over
the sources read under the credentials `mount` vends, and `@kanzo-tech/graphar/write` writes the
triples as an Apache GraphAr graph — `graph.graph.yml`, its Parquet chunks, and beside them the
RML-Core mapping and the shape document the graph document names in its `extra_info`. Every file is
written through `@fossil-lang/storage`'s `writer`, under the credential vended for the graph's job:
the host never signs a URL.

## keasy composes; there is no reader package

Three small modules, each a composition of the packages' own doors:

- **`lib/fossil/run.ts`** — `runInto`: `open`, `describe` and `artefact` (`@fossil-lang/wasm`), the
  query run on the engine a batch at a time from a temporary table, the rows grouped by subject, and
  `write(put, { rdf: { shapes, subjects } })`. `put` is the job's `writer`, or a map in memory for the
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

## A graph built before this is not read; build it again

**There is no compatibility.** keasy attaches `graph.graph.yml`. A graph that fossil's former
executor wrote is `fossil.graph.yml`, with no mapping named in its `extra_info`, so neither the attach
nor `rdf` reads it; attaching it fails as `unreadable`, and keasy says so in its own words under the
code `graph/unreadable`: *This graph's files cannot be read. It was built before graphs were written
as Apache GraphAr, or its files are damaged. Build it again to open it.*

What keasy stores about a graph's output is `folder` (where the output lands under the sink), and it
is not read to open a graph: the page mounts the job and reads `graph.graph.yml` under it. So
**nothing in the database needs rewriting, and every completed graph needs to be run again**: *Run*
on the graph writes the graph under the same folder; the earlier files stay there, unread, and go
with the folder.

A saved dashboard is a spec per relation of the join graph (`byRelation`) and kanzo-ui 0.51 keys it by
pattern (`byPattern`), refusing the earlier document. The Dashboard view says so in place of the
dashboard, and saving one replaces it; nothing is migrated.

*What would reverse it:* a deployment with graphs nobody can run again — the sources gone — and a
need to read what they hold. Then the graphs are converted once, outside keasy, not read here.

## Ask's offers yield to the person's question

Ask proposes questions to start from (`askOffers`) when the conversation is empty. The local model
takes its calls in turn, so an offer being generated stands between the person and their own question.
They now yield: once a question is the person's — typed and sent, handed over by the assistant's link
(`?q=`), or an answer on its way — no offer starts, and one in flight is stopped (`hasAsked`,
`ask-handoff.ts`; `ask-panel.tsx` cancels the query's signal). The assistant's question chips are
not changed: they are written from the preview's graph and held by Ask's oracles, and no model is
asked for them.

*What would reverse it:* offers that are cheap enough not to be a wait — a model that answers in
less than the person takes to press Send. Then they run beside the question again.

## A cut-off answer is said as one

`@kanzo-tech/llm` 0.47 rejects a structured answer that the model's context cut off as `llm/truncated`
(`reason` `context`), where it used to be "No object generated: could not parse the response" or an
uncoded failure. keasy words it (`lib/errors.ts`): *The answer was cut off. The model ran out of room
before it finished answering, so nothing was kept. Ask about less at once, or clear the filters and
ask again.* — in Ask, where the chat draws the error it holds, and in the assistant, where a Task's
failure is drawn with its code. A generation the person stopped is an `AbortError`, which the AI SDK's chat takes
as a stop and not a failure; text cut off by the context is returned with the finish `length`, which no screen of
keasy shows yet (nothing here asks the model for free text).

*What would reverse it:* a cut-off answer that a retry with less would have fixed without the person
— then the Task retries with a smaller graph in its prompt, and this message is what is left when the
retry fails too.
