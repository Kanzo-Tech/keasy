# The Assistant

Status: built (2026-12-29). *New graph* is the editor with the Assistant docked beside it. The
Assistant is **one agent** — the AI SDK's `ToolLoopAgent` — that writes the program, from nothing or
from what the editor holds, and fossil is the only judge of what it wrote. Ask's agent is the same
kind, so both run on any model the AI SDK can ask: the one in the page and the workspace's alike.

## One screen: the editor, and the Assistant beside it

The program is in the editor in the middle; the Assistant is a dock beside it that opens and closes
from the status bar (⌘I), as Discover's dock does. There is no start page and no second way in: the
editor is there from the first second, written by hand, by the Assistant, or both. *Build graph* is in
the header, and its tooltip says what stands in its way. *What would reverse it:* people who open New
graph and do not see where to begin, in a user test — then the dock opens wider, not a page of its own.

## One agent that writes the program

A request is one run of the agent (`assistant/tasks/agent.ts`). Its one tool, `write`, takes the
**whole program**; fossil checks it and the tool answers `ok` or fossil's errors, line by line, which
the agent fixes in its next step, up to eight. What it wrote last that checked clean reaches the
editor as a diff to keep or undo (`@codemirror/merge`), chunk by chunk in the editor or all at once above the composer, with a
checkpoint in the conversation to go back to the program as it was. Each step, opened, is the diff
of what it changed. A request that asks nothing of the program is answered in words.

The reference for how this looks is Zed's agent panel (zed.dev/docs/ai/agent-panel): the thread beside
the editor, the edit reviewed in the editor with Keep and Undo per chunk and for all above the composer
(`Chat`'s `pending`), a sent message edited in place and sent again with its files, a checkpoint to
restore, the model picked in the composer, and New Thread. Still Zed's and not ours: files mentioned
with `@` in the composer (here, `+`), which waits on `@kanzo-tech/ai`'s `PromptInputTextarea`, and a
history of threads.

What the agent reads besides the program: the shape documents it imports, as written, and the column
names of each file it reads and of each file picked — read by fossil's own `inputs`, `resolveDocuments`
and `profile` at its `types` depth, on the page's engine (`assistant/read.ts`). Never a row: that is
what the badge under the composer lists as leaving the browser when the workspace's model is picked.

The text is the vocabulary. There is no list of edits fossil applies, no JSON Schema of them and no
grammar: an earlier Assistant answered with edits fossil applied (`edit_schema`, fossil#109), which
could change a program and could not start one, and a deterministic one before it wrote the program
from fossil's profile and asked its decisions in turns. Both were removed for this. How often a model
gets a request right is measured (the bench beside the Assistant's thread, Qwen3 4B on llama.cpp), not
made up for in code. When the turn's last program still has errors, the answer is the app's, not the
model's, whose words could describe a change the editor does not hold: «I couldn't write a valid
program:» and fossil's first error with its help, as fossil words it (`failed` in `tasks/agent.ts`).
An error that reads badly is fixed in fossil, not reworded here. *What would reverse it:* a model the product must support that cannot write a
whole program at all — then a smaller artefact, and fossil's edits, come back for that model alone.

## The + and the file cards

The composer's row above the field starts with a **+** (`AddFiles`), as Zed's agent panel does: a page
of ⌘K with every file the workspace's sources hold that fossil reads, data and vocabularies, grouped
by connection. What is picked shows after it, each as kanzo-ui's `Attachment` with a cross, and goes
with the next request, as the lines that read each file; the sent message shows them again, without
the cross. The row under the field holds only the model and Send. The
examples (`lib/examples.ts`) are one click each in the empty dock: their files picked and their
request sent.

### A dataset's vocabulary is a file beside it

A vocabulary — the kinds of thing a graph should have, a ShEx, SHACL or OWL file — is **a dataset's**,
not the workspace's, and **a file like any other, recognised by its format**: the person picks it as
they pick data, and nothing is picked for them. Picking data once brought its connection's
vocabulary too, and Ángel (2026-12-30) read it as a click that checked two rows: the picker is by
hand, guessing nothing. A request with data and no vocabulary needs no rule of its own: a program
without one names types nobody declared, fossil refuses it, and the answer is fossil's. A connection is a storage location
and nothing more (there is no *Vocabulary* kind of connection). `@` in the editor writes a
vocabulary's line as a type import, `type { Shape } := io.shex("…")`, its shapes to name.
*What would reverse it:* vocabularies that serve many datasets — then a hub of them (LOV's kind) is a
source the **+** lists.

## The conversation is kept

The Assistant's conversation is kept as the AI SDK keeps a chat: its `UIMessage[]` under a chat id
the client makes, read once and saved whole after each reply, in keasy's `conversations` table
(`PUT /v1/conversations/{id}`), its id on the URL (`?conversation=`) once the first change arrives.
The dock's `+` starts a new conversation under a new id over the same program; the one before stays kept.
`lib/assistant-conversation.ts`'s `keptPart` is the gate: what was typed and said, the files picked by
the lines that read them, each program written with fossil's answer, and the change. The agent is
never given a row, so nothing it wrote can quote one.

## The model is the one the workspace connects

Ask and the Assistant ask **the model an admin connected** (`/v1/ai/model`), every call through the
server's relay (`/v1/ai/chat/completions`), which holds the key: a local endpoint (Ollama and the
like) or a provider's. A workspace with none shows kanzo-ui's `Empty` in their place — *No model is
connected*, and where an admin connects one — instead of a conversation that cannot answer. There is
no model in the page: Ángel chose connected models only on 2026-12-29, and the WebLLM model, its
worker, its pinned weights, its badge and the `llm/unavailable`, `llm/silent` and `llm/truncated`
problems went with it. *What would reverse it:* a model in the page that answers the Assistant and Ask
as well as a connected one does.

**The e2e suite answers the relay with a double**: `e2e/support/model.ts` connects a model for the
page (`/v1/ai/model`) and answers the relay's URL with `@kanzo-tech/testing`'s
`playwright(page, { models })`, which records every prompt. keasy's code has no branch for it. The
Assistant's unit tests use the same script, `scriptedModel` from `@kanzo-tech/ai/testing`
(`tasks/agent.test.ts`). Scenario 11 connects no model; 13–16 and the dashboard's run over the script.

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
