# The assistant, and time to smile

Status: a direction. Built: the model in the page, served from keasy's own origin and preloaded with
intent; the guided chat and its two steps, `model` and `mapping`, computed from fossil's profile with
no model ([below](#the-three-steps-and-the-one-task)); the conversation kept and the build; and
[one screen](#one-screen-the-editor-and-the-assistant-beside-it) (decided 2026-12-23): *New graph* is
the editor with the Assistant docked beside it, no question that blocks, one working line, one
**Add from a connection** with file cards, and a dataset's vocabulary as a file beside it.
**Decided, not built:** the replies after the first message, which wait for the model in the page, and
the schema and the program drawn on one diagram with React Flow and ELK; each says so where it is
described. The pattern this rests on — a *Task*: a small model in the browser fills a small artefact under a JSON Schema, a deterministic oracle checks it, a bounded loop repairs
it or asks the person — and its API, its model and its decisions are kanzo-ui's, on
[Tasks](https://kanzo-tech.github.io/ui/docs/design/tasks). fossil's half — `fossil-profile` in place
of introspect, and a mapping spec from which Fossil is emitted — is on
[Profile, and the mapping a model proposes](https://kanzo-tech.github.io/fossil-lang/docs/design/profile).
This page is keasy's part: the assistant's conversation, the metric they are built for, and what changes
in keasy's own configuration and runtime. What of it moves into kanzo-ui and fossil once they release it — the
conversation's keeping, the Tasks' guesses and the evaluation set — is said in each section below, and the order is on [cleanup](cleanup.md).

## The problem

One call writing a whole program from a prose description of Fossil does not work with a small
model: it does not see the shapes, it guesses keys and edges, the studio's checker reports after the
fact, and nothing repairs. "Done"
means "it compiles". A call through a gateway would send the question out of the
browser, and the AI would be down whenever the gateway is: the model runs in the page (below).

## Time to smile

**The metric is the time from the first file connected to the first answer of Ask in Discover.** The
smile is on the first answer about one's own data, not on "graph created". Design targets, not
measurements: the profile in about 5 s, *what is in your data* in about 20 s, the first answer under
60 s; the full graph builds in the background, and the model download is preloaded when the
assistant opens.

It is measured in three places, and nothing leaves the browser for any of them: in CI, where
Playwright times the whole path over the four examples (median and p90 per version); in user tests,
where the tester exports their local journal by hand; and in the app, which can show it to whoever
uses it.

## A guided chat, not a wizard

The person using the assistant knows their data, not RDF or ShEx. ShEx is still how the ontology is
made operational, but it sits underneath, as SQL sits under a tile.

The assistant is **a conversation built of talk, questions and decisions**, in one centred column, drawn
with kanzo-ui's chat parts (`Conversation`, `Message`) as Ask's panel is.

**The person's replies are choices, chips or questions — never free-form instructions.** What they send
or write is drawn as their message (the files with *what is it about?*, a question); a choice made on a
decision's options is not said again as a reply — it stays selected where it was made, which is where
it is changed, by picking another. A thing said twice reads as two things.

**The composer's field is the first message's**: the files and the optional *what is it about?*, sent
together. After it the conversation is the Assistant's turns and the plan; a reply typed to it waits for
the model in the page (decided, not built). *What would reverse it:* nothing to reverse yet — the field
after the first message is a decision still to take, with the model.

**A default taken is said once, with one door to its options: *I assumed: id · Change*.** The line is
what was taken, and *Change* opens the question under it; the options are not drawn beside it. This
reverses the rule that said an assumption's options are always in place, with no *Change*, because
they were a second door to the options of the decision it assumed for, and nobody read them as one —
the artifact the thread was designed in (*Asistente en un hilo*) draws the line alone, and a grid of
radios under every assumption turned a line into a form. Every decision is such a line now
([below](#assumptions-instead-of-blocks)), said in the same message as what was found — *I found
awards, laureates and institutions. Details are under Data.* — so the thread opens on one short turn,
not a paragraph and a form. *What would reverse it:* people who change an assumption and do not find *Change* — a line that reads as plain text —
then the options are in place again, and the line is their heading.
*What would reverse the whole rule:* a transcript read away from its options — exported, or shown
where they cannot be drawn — where the choice has to be said in words; then a decision answered is a
reply again.

## One screen: the editor, and the Assistant beside it

**Decided 2026-12-23 by the owner, built.** *New graph* is one screen, as Zed's: **the editor in the
centre, and the Assistant in a dock beside it** that opens and closes as Discover's dock does —
`ShellDockSwitcher` in the status bar, ⌘I — so the dock is one pattern across the app. There are two
ways in, and both land on the same screen: **describe it** — the files from **Add from a connection**
and *what is it about?*, sent — or **write the program yourself**, which opens the editor with the dock
beside it waiting for files. The Assistant writes the program *into the editor*, so what it made is
there to read and change, and nothing is a second view of it.

- **It asks before it builds.** Once there is a program, the conversation ends on a plan — *Build
  graph*: the types, where they come from, where they land — with **Build** and **Not now**, as an
  approval a tool call asks for (AI SDK's `approval-requested`, drawn with `@kanzo-tech/ai`'s `Tool`).
  **Build graph** is also the editor's header action, its primary one, and is off once the graph is
  built and the program unchanged. Once the graph exists, the page goes on to its summary
  (`/graphs/<id>`), which shows it running in this tab and then what it wrote; there is no
  *Open in Discover* on this screen.
- **The editor keeps working with no model.** The dock says what is wrong with the model and links to
  its settings; the editor, its checker and the build need none.
- **The output is a chip in the status bar** (*→ @sink/folder/*), whose ⌘K page lists the
  connections a graph can land in. The folder follows the graph's name.
- **What went.** The panel beside the conversation (*Your graph*, *Data*, *Preview*), the preview over
  200 rows, the questions on offer and the checkpoint, the focused shell and its *← Graphs*, the mode
  picker and `/graphs/new/assistant`. The program in the editor is what the preview stood for, and
  Discover is where a built graph is asked. *What would reverse it:* people who build and only then
  find the graph is not what they meant — then a preview comes back, as a state of the editor's run,
  not as a panel of the Assistant's.

## A conversation beside its graph

**Decided 2026-10-20, replaced 2026-12-23** by [one screen](#one-screen-the-editor-and-the-assistant-beside-it); kept for its rule on words. The assistant is two things side by side, as Claude is: **the
conversation on the left**, and **the graph it is making on the right**, in a panel the size of an
artifact's. It replaces the single thread decided on 2026-10-14, which put every result — what is in
the data, the preview — in the thread under the step that made it, after ChatGPT's data analysis and
Julius. That rule named its own reversal: *a preview unreadable inside the thread, or a decision and
the answers it changed screens apart, sends the assistant back to a split layout*. The owner's review
of the built thread (2026-10-20) is that evidence: the summary of the files scrolled away under the
first message, the decisions and what they changed were screens apart, and the composer's two rows of
pills read as clutter.

![The composer: one +, file cards, a vocabulary that comes with its data](assistant/composer.png)

**The person never needs to know RDF, ShEx, SHACL or any particular vocabulary.** Every word the
assistant shows is the person's or the data's: *Award · 1,018*, *won by*, *date of birth*. IRIs,
shapes and the program are one click away, under *details* and **Open in the editor**, for whoever
wants them, and nowhere else. This was already the rule for *what's in your data*; it now holds for
the whole assistant, the vocabularies included.

### One +, as Claude's

The composer is Claude's: the **+** above the field on the left, and what is picked beside it as
**file cards** — *awards.csv*, then *+4 more files · Nobel laureates* — each with a
cross. The **+** is kanzo-ui's `Menu`: *From a connection*, each readable connection (`readable`: data,
not the sink) a submenu that lists its files when it opens, every folder's included, as checkable items
with their size, **Select all** first. A connection's vocabulary comes with its data as a card of its
own. Picking files asks nothing: they are read when the first message is sent, which carries the files
and *what is it about?* together. Until then the page is the question and the composer, in the
middle, as Claude opens.

*What would reverse it:* a connection whose readable files do not fit a submenu — hundreds — then the
submenu gains a search, as Claude's does.

**Decided, not built:** *Upload files* and *From an existing graph* beside *From a connection*, and a
search over a connection's files. What goes: the pills above the field (one per readable connection,
each with a menu of checkable files), and the *Data* / *Vocabularies* rows a first sketch of this page
drew. Two kinds of pill asked the person to know which of their files were data and which were a
vocabulary — a question about the technology, not about their data. *What would reverse it:* people
who cannot find their files behind a **+**, in a user test, where a pill per connection showed them —
then the connections come back as pills, still one row, and the cards stay.

### A dataset's vocabulary is a file beside it

A vocabulary — the kinds of thing a graph should have, their fields and the words for them, a ShEx,
SHACL or OWL file underneath — is not the workspace's, set up once by an admin: it is **a dataset's**.
The Nobel vocabulary goes with the Nobel files, and another dataset in the same workspace has its own
or none. So it is **a file like any other, recognised by its content**, and nothing else marks it:

- **Picking files from a connection brings the vocabulary files that connection holds**, as one card
  of their own, *Nobel vocabulary · comes with Nobel laureates*, which the person may remove. The data
  and its vocabulary are one connection: `s3://…/nobel/` holds `data/` and `shapes.shex`.
- **A vocabulary file attached on its own** — uploaded, or picked from any connection — is recognised
  the same way and used for the files beside it. This is how one vocabulary serves several datasets:
  it is picked where it lives. The card says *vocabulary*; the person never says so.
- **A graph built before keeps its words**: *From an existing graph* brings its vocabulary with it.

What the vocabulary does is unchanged from the person's side: the assistant uses its words where they
fit (*Person*, *date of birth*) and asks, in plain words, about what is not in it (*"motivation" isn't
in your vocabulary. What is it?*).

**What goes: the Vocabulary kind of connection** (`ConnectionKind::Vocab`, the *Vocabulary* tab on
Connections, the studio's *vocabulary* label on a connection) — a second way of saying what a file's
content already says. A connection is a storage location and nothing more; the studio reads a file as
a vocabulary or as data by its format, as the **+** does. This was option (a) of 2026-10-20, a
vocabulary found by its content inside the data's connection, taken over (b), a data connection naming
a Vocabulary connection: (b) kept the kind, added a link to it, and still needed recognition by content
for a file attached on its own — three ways of saying one thing where (a) has one. And every dataset
keasy has (Nobel, OpenFlights, SNB) has exactly one vocabulary, beside its data under its own prefix,
serving no other — the evidence (b)'s own reversal named.

**Why *vocabulary*** (the owner's call, 2026-10-20). It is the word of the hub it is heading for —
LOV, *Linked Open Vocabularies* — and of the connections keasy already has, so the person learns it
once. *Dictionary* was set aside first: a *data dictionary*, to the people this is for, describes the
columns of the files they have, and this describes the graph they want — the opposite direction.
*Schema* was the other candidate, the word *Your graph* is drawn as; it stays the name of that view,
which draws whatever the graph is, from a vocabulary or not. *What would reverse it:* people in a user
test who read *vocabulary* as a list of words and do not expect it to shape their graph.

**Where it is going: Alejandría**, a hub of vocabularies shared and versioned on their own — LOV, with
search over terms and a vocabulary proposed for files that bring none. It is the catalogue (b) would
have grown connections into, which is why (b) is not a step towards it: a vocabulary that comes with
its data stays a file beside it, and one from the hub is a source the **+** lists, *From Alejandría*.
The candidate terms `model` ranks ([below](#model--structure-and-names-from-the-profile))
are then a search of the hub.

*What would reverse it:* vocabularies that serve many datasets before Alejandría exists — then they
are picked by hand from where they live until it does. Or people who do not find a vocabulary that
came with their files, because a card among file cards reads as data — then it gets a row of its own
above them, still with no choice to make.

### One diagram, two views

*Your graph* draws kinds of thing and their links — five to thirty boxes with labelled edges, a **?**
that leads to its question, a click that renames — never the data's vertices. That is not the job of
`@kanzo-tech/graph`, whose cosmos.gl canvas draws thousands to millions of points on the GPU and is
weakest where this view lives: labels, anchored popovers, keyboard focus. And it is not the only
diagram wanted: **a Fossil program is a graph too** — files and their columns, the rules that map them,
the kinds of thing and fields they make — and the studio should draw it beside its text.

**One part, generic, in kanzo-ui: `@kanzo-tech/graph/diagram`** — a thin layer over React Flow
(`@xyflow/react`) and ELK (`elkjs`, layered, in a worker): nodes are DOM, so kanzo-ui's `Popover`,
`Badge` and buttons go inside them; ports, labelled edges, zoom, fit, selection and keyboard focus are
given; the layout stays put as answers change. It knows nothing of Fossil or RDF. Both libraries are
MIT and large (React Flow about 50 kB, ELK far more), so they are **optional peers behind the subpath**,
never the root barrel, as `/table` and `/analytics` are.

**Two views on it, both read from the same thing: the RML mapping fossil makes of a program**
(graphar's `rdf(graph)` over the preview's graph — its types' classes, its properties' predicates,
the mapping and the shapes the writer saved; `program.mapping()` left fossil in 0.3.0-alpha.35):

| View | Draws | From the mapping | Where |
|---|---|---|---|
| **Schema** | kinds of thing and their links (*Award —won by→ Person*) | classes and predicates | the assistant's *Your graph*; a *Schema* view in Discover |
| **Program** | files → columns → mapping rules → kinds and fields, left to right | logical sources, triples maps, subject and predicate maps, joins | the studio, beside the editor; *details* in the assistant |

**Why the mapping, and not Fossil's text:** it is already the program's structure, made by fossil for
every program, and already read in the page; a second parser of Fossil in TypeScript would be a second
reference that drifts, and whatever fossil compiles is drawn.

**In the studio, the editor and the *Program* view are linked**: a node hovered lights its lines, a
line under the cursor lights its node. That needs, from fossil, the source span of each rule beside
the mapping — fossil's IDE already has them for its outline. Read-only first. **Editing on the
diagram comes later and always goes through the program**: a rename, a field left out, a key changed
is a change to the Fossil text, checked by fossil like any other — never a second model of the program.
The references: dbt's lineage, RMLEditor's and Matey's mapping diagrams, and visual data tools whose
code stays the source of truth.

*What would reverse it:* what a person wants to see of a program that RML does not say — filters,
transforms, joins RML expresses badly — then the *Program* view reads fossil's own operator algebra
(its MIR) instead of the mapping, and *Schema* stays on the mapping. Or ELK's weight for pages that
never draw more than a handful of kinds — then a layered layout of kanzo-ui's own over SVG, behind
the same subpath.

### The model badge in the dock's header

The model's badge (`ModelStatus`, kanzo-ui's `ModelBadge`) sits in the Assistant's dock header **and
only says what is wrong**: a model that failed to load, with its retry, or one outside the device
(#210). Ready, or still loading, it says nothing (`loading={false}`); a green *Model ready* was a thing
to read that said nothing to do (2026-12-22). *What would reverse it:* a dock too narrow for it — then
it goes in the composer's toolbar, as Ask's does.

### One line while it works

**The thread says what the assistant is doing now, in one line, and the editor holds what it wrote.**
While work runs, the last line of the thread is that work with `Working`'s spinner — *Reading 6
files*, *Naming the kinds of thing*, *Writing the program*, *Building the graph* — and it goes when the
work is done: the result is already in the editor, and the assistant's next message says what it
found, in a sentence. A Task's
problem stays where the line was, with **Retry**. The line is derived each time from what the
conversation already knows (`working.ts`: the reading, the `model` Task, the program, the build)
and is not kept.

Decided 2026-10-20 over a list headed *What I am doing* — every step done, under way and to come, in
three lists down the thread (AI Elements' `ChainOfThought` in shape, `chain-of-thought.tsx`). The list said
twice what the result shows, and what is left to do is the plan's: **Build graph**, asked for. `chain-of-thought.tsx` goes, and it is no longer a
candidate for `@kanzo-tech/ai`. *What would reverse it:* people in a user test who cannot say what is
left before they can build — then the steps to come come back, as one list above the plan. Or a Task
whose attempts and oracles' diagnostics are wanted on request — then its line opens as AI SDK's `Tool`
does, as the plan already does.

### Building closes the conversation

**Built 2026-10-14, redrawn 2026-12-23.** **Build**, on the plan or as the header's **Build graph**,
saves the conversation and creates the graph under it; the plan reads *Building*, and the page goes
on to the graph's summary as soon as the graph exists, or the plan says the build's problem with
**Retry**. The composer is replaced by *This
conversation built a graph and stays as it was built · Start a new graph*, which opens *New graph*,
clean. A conversation opened after its build, by its id, is the same thread read to its end under the
same bar, with nothing to answer, choose or save. A program changed by hand in the editor is the
person's own: it is saved as a draft, and building it builds the draft, with no conversation — a
conversation is the record of what *it* wrote. *What would reverse it:* people who build and then keep
refining in the same place, for whom the new conversation reads as a wall — then a build is a state of
the editor marked built and the conversation stays open.

### What is kanzo-ui's, and what is keasy's

**From kanzo-ui**: `Conversation` and `Tool` (`@kanzo-tech/ai`), `Resizable` and `Shell`'s dock
parts, the `Command` the ⌘K pages are made of, and the schema view (`@kanzo-tech/graph/diagram` and its
*Schema* and *Program* views, [above](#one-diagram-two-views)) — all but the last exist.

**keasy's**: **Add from a connection** and its file cards over the connections' listings; the
recognising of a vocabulary file and bringing it with its connection's files; the plan and its
approval; closing the conversation on build.

Why a conversation rather than screens: it is **one presentation with Ask**, which is where the person
goes next, so the hand-off is the same surface continuing; **the transcript keeps what was decided**,
in order, where a wizard's earlier screens are out of sight once passed; and it is still **bounded by
the Tasks** — `model` and `mapping` are written under their schemas and the
oracles check them, and each turn is a Task's output or the person's pick from it. Nothing the person
types is an instruction to the model.

The program is written into the editor beside the conversation, under the editor's own checks.

**Assumptions instead of blocks.** Every decision is taken at the option fossil recommends — the
first, the safest — and said as an assumption, *I assumed: Only a link: awards → institutions ·
Change*, changed later behind **Change**. That includes the one with two right answers — *is a row
of affiliations only a link, or a thing counted on its own?*: the program and the build
take the recommended option, so **Build graph** is on from the start. Decided 2026-12-22,
reversing 2026-10-20, which kept that decision open and the build waiting on it (*1 question with no
safe answer*): a disabled button read as broken, and the wait was the one thing between the program
and a graph — the reversal that decision named. *What would reverse it:* graphs built at a default
their person would not have taken, found after the fact — then the decision is asked again before the
build, in the conversation, with its options in the open.

**What would reverse it:** an evaluation where people finish faster, or with fewer corrections after
the fact, in a wizard than in the guided chat — then the turns become screens again, over the same
Tasks. And people changing most assumptions after the fact puts those decisions back in front of the
build.

## The three steps, and the one Task

Everything the chat shows is computed from the files, and the page's model is asked one thing: whether
a question the person typed can be answered, through Ask's own Task. The steps — `model` and
`mapping` — live under `graphs/new/_parts/assistant/tasks/`, are pure, and are
tested over a small Nobel profile; `use-assistant.ts` is the one place that runs them.

**Why no model writes them** (2026-10-20). Each step was a Task for the 4B model in the page, and on
Nobel, six files, the first local run stopped on `llm/truncated`: the names of every slot, the program
and the chips did not fit its 4096-token context. Each was already held to a closed list — the
profile's names, fossil's grammar, the resolver's paths — so the model added little the files' own
words did not, and cost tokens, attempts and wrong answers. *What would reverse it:* a model in the
page whose context holds a large dataset's profile, and an evaluation where its names or questions
are preferred over the files' own — then the step that gains is a Task again, under the same oracle.

**The profile is the context, and it is a `compute`.** The picked files are read once with
`profile()` from `@fossil-lang/wasm` — columns and types, counts, candidate keys, inclusions and a
few sample rows — in place of introspect's `DESCRIBE`. *Here's what's in your data* is drawn from
it before any model is asked: one thing per file, its count when the profile read every row
(`sampled` false; a sampled count is not said), and what it holds. *What would reverse it:* a file
whose profile takes too long for the reading line; then the reading takes `depth: "types"` first and
the rest in the background, the way fossil's profile already splits.

### `model` — fossil's, from the profile

- **Inferred** (`infer` of `@fossil-lang/wasm`): the profile, with the person's answers declared, is
  a `Schema` in W3C CSVW's words — each table's `primaryKey`, each column's `datatype` and the table
  it `references` — and every `Decision` fossil made between candidates. A declared facet is taken as
  it is and the rest inferred, as DuckDB's `sniff_csv` answers the call one would write and the
  options passed win. Keys and references are scored by HoPF (Jiang and Naumann, 2020): a key by its
  cardinality, length, position and an id suffix, a reference by its name's likeness to the table
  and how its values spread over the key's. fossil keeps the rules; keasy keeps none. Names are the
  files' own, said as given and not singularised (`laureates` → `Laureates`): a heuristic for it
  made `Purchasis`.
- **Decisions** are the ones fossil did not settle — `settled` is the evidence choosing with no
  weight choosing for it: a key no worse than every other in each feature, a reference whose name and
  values agree — worded by keasy (`decisionOf`): which column tells one row from another, whether a
  column holds another file's rows or a value, whether four-digit whole numbers named a year are a
  year, and which of two columns keeps a name. Each is assumed at its first candidate and none
  blocks. Under it, in grey, is why, said from the candidate's features (*the name laureate id points
  to laureates, but its values bunch up in one corner of theirs*), so an assumption is never a black
  box. Each names the file and column it is about (*I assumed for laureates · country: One of the
  countries*), because two with the same answer read as one said twice. A settled decision is not said. The person's answer is declared to `infer` (`declaredOf`):
  `infer` is asked once with nothing declared, which raises every question, and once with the
  answers, which is the schema — so an answered decision stays on screen at the person's pick.
  Decided 2026-12-23, replacing `Ambiguity` and `choices`, which named a default and gave no reason
  for it. *What would reverse it:* people who still cannot tell why something was assumed from the
  grey line — then the features are shown as they are, beside each option.
- **What it fills**: `understanding.relations` — one line per table with a key, with a real example
  from the sample rows (`relationsOf`) — and `decisions`.
- *What would reverse it:* a schema fossil cannot infer that keasy's person needs — then it is
  fossil's `infer` that learns it, not a pass here.

### `mapping` — fossil writes the program of the schema

- **Written** (`write` of `@fossil-lang/wasm`): the one program the schema implies, as W3C's Direct
  Mapping reads a database's keys, every IRI under the workspace's origin — the types imported from
  `types.shexj`, the ShExJ `write` makes beside it, the sources bound, one mapping per table with a
  key and one more per relation read across a link file. A table no key identifies and no relation
  crosses is left out, and said: *I left out countries: nothing tells one of its rows from another,
  and nothing links to it* (`leftOut`), so a file never goes missing in silence. keasy
  writes no Fossil. The ShExJ is kept with the program (`Program.documents`, the graph's
  `documents`), because a source connection is never written, and fossil's `open` takes it as is.
- **Checked**: fossil opens the program, types the sources with `describe` at `depth: "types"`, and an
  error of `diagnostics()` is a schema the files do not hold, thrown and said where the conversation
  stopped (`writeProgram`).
- **What it fills**: the program, written into the editor beside the conversation, which the build
  runs. The chat never shows Fossil.

**The assistant's own sentences need no plural, singular or article.** A name is said as given
(`splitWords`, `lib/words.ts`, the one split the assistant reads since `@kanzo-tech/relations` left
kanzo-ui), never inflected: *Only a link: laureates → institutions*, *A thing of its own:
affiliations*; counts are digits after a label, so no noun is counted into its plural. English
morphology is what no library offers and a heuristic for it is wrong at the first irregular noun, so
there is none. *What would reverse it:* a library offering inflection by language.

**Failure is said, not swallowed.** A Task that throws, or whose oracles still refuse after its
attempts, fails where its line was, with its problem (`llm/failed` when it has no code of its own) and **Retry**
on it; nothing downstream runs on a refused artefact.

## The pipeline

**Proposed 2026-10-21, not decided.** What the assistant does today grew a step at a time, and it
shows: the same graph is described four times, the program is written as text by string templates,
a typed question is put to the model twice, and a typed line is sorted by its first verb. This is the
pipeline it should be — one row per stage, each a function of the stages before it, each artefact
checked by a deterministic oracle — and what each stage replaces.

**The rule: code lists, checks and runs; the model reads the person's words and picks from what code
listed.** Every model call is a kanzo-ui Task (`runTask`): a closed context sized by one slice (a
question, one source, one list) — never the dataset, so it fits the 4B model's 4096 tokens on any
dataset — a schema, oracles, a bounded repair, and a fallback that is the computed answer. Nothing
else in the assistant calls the model. The references draw the line in the same place: ThoughtSpot's
Spotter has the model translate a question into search tokens and a deterministic engine write the
SQL; Snowflake's Cortex Analyst and Databricks' Genie answer over a semantic model people define and
keep *verified queries* or *trusted assets* no model is asked again; Karma (USC/ISI) and SemTab's
column annotation take a mapping's structure from the data and ask a model only what a column means,
from the target's own terms.

**Two dimensions: the data and the model.** A data file is a type provider of the sources; a ShEx is
a type provider of the targets (fossil's `Vocabulary.imports`: each shape, and the properties a
mapping of it may write). A program is the mapping between the two. With a ShEx, the program maps
onto it; with none, the program declares its own types under the workspace's IRIs, and the person
changes them in the editor, beside the conversation. The assistant does not write an ontology.

| # | Stage | From | Artefact | Who | Oracle |
|---|---|---|---|---|---|
| 1 | **Pick** | the + | files, and a ShEx if one is picked | person | — |
| 2 | **Profile** | 1, on send | fossil's `Profile`: columns, keys, inclusions, sample | fossil | — |
| 3 | **Schema** | 2 + answers | fossil's `Schema` (CSVW): each table's key, each column's datatype and reference; and the decisions it made, with their evidence | fossil | valid by construction |
| 4 | **Align** | 3 + ShEx | each source onto a shape, each column onto a property | code, then a Task for what is left | closed list; 6 |
| 5 | **Program** | 3 (+ 4) | the Fossil program, emitted from a mapping spec | fossil | 6 |
| 6 | **Build** | 5, approved | the graph over every row | fossil | — |
| 7 | **Ask** | 6, in Discover | an answer card, kept as Ask's turn | Ask's Task, or none for a spec | Ask's oracles |

What each stage replaces:

- **3, one model** (built with fossil 0.3.0-alpha.34). `Structure`, `Draft` and `Accepted` were
  one model in three passes. It is fossil's `Schema` now, inferred from the profile and the person's
  answers (`infer`), what the decisions read, the program is written from, and the Data tab says.
  Names are the files' own, said as given, so a type is its file's words in PascalCase
  (`laureates` → `Laureates`), for the person to rename in the editor.
- **5, fossil emits the program** (built with fossil 0.3.0-alpha.34): keasy hands it the model and
  `write` answers the text; keasy writes no Fossil.
- **6, no preview** (2026-12-23): the preview over 200 rows, the offers written over its graph and the
  questions asked of it went with the panel; the program in the editor is read before it is built,
  and a built graph is asked in Discover.

**What stays the model's:** reading the person's words — a typed question (Ask, in Discover) and a column's meaning against a ShEx (`align`). **What never is:** keys, structure,
conversions, joins, the program's text, or a term no list offered. *What would reverse it:* a model in
the page whose context holds a large dataset's profile, and an evaluation where its schema or its
program beats the computed one; then that stage is a Task under the oracle it already has.

**How it is held.** Each stage is a pure function with a test over the Nobel fixture; each Task is
tested with a scripted model (`support/model.ts`) that answers, refuses and goes silent, with its
fallback asserted. A Task's quality is an evaluation, per model version: for `align`, the four
examples against their hand-written `shapes.shex`, scored by the terms taken as a person took them
and the rows that conform; for `focus`, three sentences per example and the four chips a person
would expect, scored by overlap.

**Order.** 8 first (it removes a model call and the text-matching), then 6–7 (it removes the
prediction), then 3, then 4 and `focus`; 5 when fossil exports the emitter.

## The conversation is kept

**Built 2026-10-13**, as reference chat systems keep one — the AI SDK's `UIMessage[]` per chat id,
resumed with `useChat({ id, messages })`; Vercel's chatbot template's `Chat` and `Message` tables;
OpenAI's Threads: a `conversations` table (`GET` and `PUT /v1/conversations/{id}`, the id a UUID
the client makes, as the AI SDK's chat ids are, and the first save starting it), its messages a JSON
array keasy never reads, under a 256 KiB cap; and a `conversation` on each graph, set when it is created from its creator's own. The decisions
are data parts of those messages (`data-decision`: the options offered, the one taken, whether it was
assumed), so Discover's *What I decided* reads them from the graph's conversation and shows each decision and
what was chosen, as a record.

**A built graph is written once and read many times. Discover shows the decisions without *Change***,
and a built conversation is not reopened for editing: there is one door to a decision, in the thread,
while the person is still preparing (*I assumed: id · Change*), and Build shuts it. A
different decision is a new build, from *Start a new graph*, with a graph of its own; the
first graph keeps what it was built with. There is no `?decision=` route that opens the assistant at a
decision. *What would reverse it:* evidence that people need to amend a built graph in place, for
whom a new build per change is a wall — and even then it is a build of the graph again, not an edit
of the conversation it came from. `useAssistantConversation(id?)`
(`lib/assistant-conversation.ts`) is the web's side: `{ id, messages, save, decisions }`, over
`@kanzo-tech/ai`'s `useKeptChat`.

**One message per turn** (`conversation.ts`'s `messagesOf`): each carries a `data-turn` with its
kind, and its id is the kind and what it is about (`decide:<decision>`, `plan`), so a save of a message already there replaces it and a new result adds one.
The person's messages are `user` messages (`sent`): the
first carries `data-files` and `data-about` together, as the composer sends them, and the working line is
not kept — they are said again from what the conversation knows; `data-decision` on a decision answered (`option: null` while it is asked;
the last word on each wins), The plan message carries
`data-program`: the program written and the option each decision stood at, the conversation's last word
on what it wrote. `restore` reads the same parts back, and the thread starts where it stood: the
files read again without listing their folders (a file whose connection is gone is said, as a problem
of the reading), the last choices taken again, an assumption left to its default,
and its program in the editor until the mapping writes it again. The `model` Task is
asked again, from the profile, so a decision is raised again by its id. *What would reverse it:* a
model that raises other
decisions on the same files when asked again — then the accepted `model` artefact is kept too, as
structure, and reopening skips the Task.

**Saved whole after each reply, not appended.** The array is small — structure only, below — and
whole is what the AI SDK hands back on finish; the thread grows at its end, but a decision's last word
changes a message already saved, which an append cannot say; and a
save sent twice, or retried after a timeout, is one save. *What
would reverse it:* conversations long enough that a reply's save is felt — then messages get rows of
their own, as the chatbot template's do, and a save sends what changed.

Saving starts at the person's first reply on the page — a conversation opened and only read is not
saved again — and waits while the files are read or the `model` Task answers, when the messages after
them are not said yet and a save would drop them. The id saved under goes on the URL
(`?conversation=`), so a reload resumes it.

**A conversation a graph was built from is that graph's record**, as a submitted graph's script is
(`graph/not-draft`): a save over it is refused (`conversation/built`). The thread says so where it
applies: building closes it, and its composer gives way to *This conversation built a graph and stays
as it was built · Start a new graph* — a new conversation, so a
change rebuilds as a new graph with a conversation of its own, and the first graph still lists what it
was built with. Opened by its id, a built conversation is that same closed thread, read-only: it
answers nothing, takes no choice and is never saved, so it does not fork. The note above the first
message of a built conversation, and the save that quietly carried on in a new one, are gone.

**What is stored, and what is not.** The premise is that the person's data never leaves the browser,
and a saved conversation is no exception. Stored: the messages' kinds and ids, the options offered in
keasy's words, the person's choices, what they typed — the *what is it about?* sentence —, the files
they picked as locations (connection and path), and the program written
and its choices. Not stored:
sample rows, example values, counts, column statistics, an answer's rows, the assistant's prose (which
quotes a row: *e.g. Marie Curie · Physics · 1903*), a file's contents, and an option's `detail`. They
are recomputed from the profile when the conversation is opened again. One function holds it,
`toStored`, through which every save and every read goes: an allow-list, each kept part rebuilt from
the fields it may hold, so a field added upstream does not ride along unread; its test sends a message
carrying example rows through it and finds none. *What would reverse it:* a need for the exact
transcript, rows and all — an audit, a support case — and then it is stored in the person's own
storage, under their own credential, never in keasy's database.

**The keeping is `@kanzo-tech/ai`'s, and the store and the filter keasy's** (kanzo-ui 0.46,
`useKeptChat`). Reading once per id, validating what comes back with the AI SDK's
`validateUIMessages`, and saving whole after each reply, one save at a time, are the library's;
keasy hands it `load(id)` and `save(id, messages)` against `GET` and `PUT /v1/conversations/{id}`,
and `keep` — `keptPart`, the allow-list `toStored` is made of, part by part. A message the filter
leaves no part of is not stored. What stays keasy's is the rule of its record: a conversation a graph
was built from is not saved over — opened, the chat shows it closed and saves nothing; built from
meanwhile, in another tab, the save that meets `conversation/built` fails and says so.
*What would reverse it:* a second guided chat in the library that needs a different saving rule —
appended, not whole — and then the library's piece is the narrower one and keasy keeps its own rule;
or the library's `keep` running anywhere but on keasy's side of the save, which would put the privacy
premise in someone else's hands.

## What left keasy's configuration

**Done 2026-10-13**, on kanzo-ui 0.44's `localModel`: one model, in a worker of its own, for Ask, its
offers and the assistant alike — since kanzo-ui 0.46, the first model `/models/app-config.json` lists.

| Before | Now |
| --- | --- |
| `ai-gateway`, `ai-postgres` and, locally, `ai-models` with Docker Model Runner | none |
| `KEASY_AI_URL`, `KEASY_AI_CHAT_CONTEXT`, `KEASY_AI_COMPLETE_CONTEXT`, `AI_CHAT`, `AI_COMPLETE`, `AI_DB_PASSWORD` | none: the page reads `/models/app-config.json`; no listing, no model |
| the BFF's `/api/ai` forward, with its token exchange for the `ai-gateway` audience | nothing to forward |
| context windows that must match the deployed model | the window travels with the model |
| `make demo` switches the gateway to Qwen3 and back | the demo uses everyone's model |

**The weights come from WebLLM's own arrangement, pinned** (2026-10-14). The browser fetches the MLC
weights from Hugging Face and the compiled library from GitHub, the two places WebLLM's prebuilt list
names, and keasy hosts neither: what it serves is one static file, `web/public/models/app-config.json`
— WebLLM's own `AppConfig`, which `lib/ai.ts` hands to `@kanzo-tech/llm`'s provider once,
`localProvider({ baseURL: "/models", worker })`, and which serves exactly what it lists; a listing
that lists nothing is no model, and Ask and the assistant say so (`llm/unavailable` with
`reason: "unserved"`). keasy's code names no model, no URL and no pin. Unlike the prebuilt list, the
record is pinned: `model` is the weights' repository at a commit
(`.../Qwen3-4B-q4f16_1-MLC/resolve/<40 hex>/`), `model_lib` the library at a commit of
`binary-mlc-llm-libs`, under the release of WebLLM it was compiled for, and `integrity` is WebLLM's
SRI on `mlc-chat-config.json`, the library and `tokenizer.json` — the three it verifies; `ai.test.ts`
holds the record to WebLLM's `ModelRecord` and `AppConfig`, every URL to a commit, and the library to
the installed release. A commit-sha URL resolves on Hugging Face (checked 2026-10-14); the large
files redirect to `us.aws.cdn.hf.co`, which answers CORS with `*`, range requests included. The
browser therefore needs egress to `huggingface.co`, `us.aws.cdn.hf.co` and
`raw.githubusercontent.com`; the CSP's `connect-src https:` already covers them, and a policy that
enumerated hosts would add exactly those. Privacy is unchanged: inference stays in the page and
nothing about a question is sent; what the three hosts see is a download of public files, with the
person's IP address and user agent.

To point keasy at another model or host, edit that record: `model` takes the base URL of any host that
serves the same files, `model_lib` the library for the WebLLM release the web installs (`v0_2_86` in
its path today), and `integrity` the SRI of the three files whose bytes are pinned — `openssl dgst
-sha256 -binary <file> | base64`, prefixed `sha256-`. A host of your own must answer cross-origin
requests (`Access-Control-Allow-Origin`), range requests included, and its hostname joins the egress
list above.

What this does not cover, and nothing here has verified: the weight shards. WebLLM checks no hash on
them, so the commit in the URL is the only pin — a commit's files do not change, and Hugging Face
could still withdraw them. Hugging Face's terms have not been read for this use. Its anonymous
resolver limit is 3,000 requests per five minutes per IP address, and a first load is about 80
requests, so a few dozen first loads from one shared address in that window are refused (HTTP 429)
and the model fails to load, retried by the person. Whether the CDN host answers CORS identically
from every region is unverified: only `us.aws.cdn.hf.co` was seen. The browser keeps the files in Cache Storage, so
only the first load pays any of this.

*What would reverse it:* an organization that cannot open egress to Hugging Face and GitHub, or many
first loads behind one IP address meeting the limit — then the operator mirrors the files to a host
of its own and edits `app-config.json` to name it (above); and Hugging Face's terms,
once read, forbidding this use.

**The download starts with intent** — when a graph opens, or the assistant — not when
Ask's panel does: `usePreloadModel` calls `loadLocalModel` once per page, in the background, and the
page works without the model meanwhile. How it stands is `@kanzo-tech/llm/local`'s `localModelLoad`,
drawn as kanzo-ui 0.45's `ModelBadge` (`ModelStatus`) in Ask's composer and the page's header over the
assistant —
*Preparing the model · 42%* (Ask's composer only), or *Model failed* with the problem behind it, and
nothing once it is ready; a question
asked meanwhile waits for it. WebLLM keeps it in
Cache Storage, behind `navigator.storage.persist()`. Not yet: versioning — the old one serving until
the new one is whole. *What would reverse it:* people who open graphs and never ask, on metered
connections — then the download waits for the first screen that asks.

**The e2e suite runs on `@kanzo-tech/llm`'s model double**, because CI's Chromium has no WebGPU:
`e2e/support/model.ts` registers a scripted model with `@kanzo-tech/testing`'s
`playwright(page, { models })` before the page loads. It goes into `@kanzo-tech/llm/local`'s provider
registry, which `localModel()` asks before the models the origin serves, so it answers in their place
— its load included — and every prompt is recorded. keasy's code has no branch for it, and the
library's has none either: a test is a provider like any other. A script that runs in the page before
keasy could register one too, as it could replace `fetch` or `Worker`; one that runs there can already
do anything the page can. The Tasks' unit tests use the same double, `scriptedModel` from
`@kanzo-tech/llm/testing` (`nobel.fixture.ts`). Scenario 11 still forces a browser without WebGPU,
with no script; 12–16 and the dashboard's run over the script. What it cannot show is WebLLM itself:
that the pinned shards load and answer is a browser with WebGPU's to check (open a graph, then
kanzo-ui's evaluation set). *What would reverse it:* a page that runs third-party script before its
own — then the registry must refuse what the page did not register, in the library.

## A run is the page's engine and graphar's writer

fossil has no executor: a program is `compile()`, a `Plan` of DuckDB queries, one per vertex and
edge type, and the host runs them. `startRun` (`graphs/[id]/_parts/use-browser-graph-runner.ts`) runs it with `runInto` on the
page's engine, which DuckDB-WASM runs in its own worker, so the page paints and its Stop is pressable
while the queries run; graphar's writer has DuckDB `COPY` every Parquet chunk in that same worker,
and only the information files and the mapping come from its wasm module on the page. keasy keeps no
worker, protocol or port of its own. *What would reverse it:* a graph whose layout blocks the page —
then that part of the writer moves into a worker of graphar's, not one here.

## Cross-origin isolation

Only needed if a threaded WASM fallback for the model is ever decided (kanzo-ui's page says why
there is none at first). What was checked on 2026-10-12, with `Cross-Origin-Opener-Policy:
same-origin` and `Cross-Origin-Embedder-Policy: require-corp` added to `next.config.ts`'s headers
locally, against the dev stack:

- `auth.spec.ts` and `discover.spec.ts`: 14 of 15 passed — sign-in through Keycloak, a graph run to
  completion in the browser over the dev S3 store (`runToCompletion`), and Discover over its graph.
  The one that failed, *the view and the dock's panel are the URL's*, fails the same way with the
  headers off: React Query's dev-only devtools overlay takes the dock's click.
- A test that opened Discover over that graph read `crossOriginIsolated` true and `SharedArrayBuffer`
  defined, and saw no request blocked by COEP.
- From the isolated page, a ranged `fetch` of a presigned `e2e/data/people.csv` on the dev S3 store
  (`s3.localhost:9000`, another origin) answered 206 with `Content-Range` exposed: a CORS read, which
  COEP admits.
- By reading: the CSP keeps scripts, workers, `.wasm`, images and fonts on this origin; sign-in is a
  redirect to Keycloak with no popup; the two `target="_blank"` links carry `noopener`.

**Not checked:** a read from Azure — the dev stack has no Azure emulator. The e2e that ships with the
headers adds one, and asserts `crossOriginIsolated`.

## Order

**Ask's evaluation set is kanzo-ui's** (moved 2026-10-14, `packages/ai/eval`): it scores
`@kanzo-tech/ai/data`'s `ask` Task, which is kanzo-ui's, beside the Nobel fixtures it is asked over.
keasy keeps no copy: `e2e/eval`, its `eval` project and script, and the four assistant examples that
nothing ran are gone. *What would reverse it:* a measure that only keasy's page can take — the
assistant's whole flow, file to first answer, which is *time to smile* — and then that one lives here,
written when something runs it.

The reference pass (2026-10-12, Qwen3-4B through Model Runner, the Ask of the day) answered **2 of
10** right; what failed, and what the Task changed for it, is kanzo-ui's to record beside the set.
Phase 1 (Ask as a Task) touches `discover/_parts/ask-panel.tsx`; phase 3 is the guided chat, which
replaced the wizard on 2026-10-13, and on 2026-12-23 became the dock beside the editor that *New graph* opens. The gateway, the
BFF's `/api/ai` forward and their configuration went the same day. The phases are on
[Tasks](https://kanzo-tech.github.io/ui/docs/design/tasks#phases).

The `nobel-assistant` demo (`e2e/demos/nobel-assistant.demo.ts`) keeps its subtitles at the top and the
model double answering at a model's pace, and is rewritten with each step.

**The order of what was decided on 2026-10-20**, each useful alone: (1) `model`'s structure from the
profile and the honest failure — it mends what the owner hit, with no new layout; (2) one screen, the editor and the Assistant's dock (2026-12-23, in place of the shell and the panel); (3) kanzo-ui's `graph/diagram` with its *Schema* view; (4) the **+** and file cards; (5) vocabulary files recognised by content, the Vocabulary kind of connection removed,
and terms from the vocabulary in `model`; (6) the *Program* view in the studio, linked to the editor, once fossil gives each rule's span. The `nobel-assistant` demo follows each step.
