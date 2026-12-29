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
made up for in code. *What would reverse it:* a model the product must support that cannot write a
whole program at all — then a smaller artefact, and fossil's edits, come back for that model alone.

## The + and the file cards

The composer has a **+** (`AddFiles`): a page of ⌘K with every file the workspace's sources hold that
fossil reads, data and vocabularies, grouped by connection. What is picked shows as **file cards**
beside it, each with a cross, and goes with the next request, as the lines that read each file. The
examples (`lib/examples.ts`) are one click each in the empty dock: their files picked and their
request sent.

### A dataset's vocabulary is a file beside it

A vocabulary — the kinds of thing a graph should have, a ShEx, SHACL or OWL file — is **a dataset's**,
not the workspace's, and **a file like any other, recognised by its format**: picking data from a
connection brings the vocabulary files that connection holds, as a card of its own the person may
remove; a vocabulary picked on its own serves the files beside it. A connection is a storage location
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

## The model badge in the dock's header

The model's badge (`ModelStatus`, kanzo-ui's `ModelBadge`) sits in the Assistant's dock header **and
only says what is wrong**: a model that failed to load, with its retry, or one outside the device
(#210). Ready, or still loading, it says nothing (`loading={false}`); a green *Model ready* was a thing
to read that said nothing to do (2026-12-22). *What would reverse it:* a dock too narrow for it — then
it goes in the composer's toolbar, as Ask's does.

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
do anything the page can. The Assistant's unit tests use the same double, `scriptedModel` from
`@kanzo-tech/ai/testing` (`tasks/agent.test.ts`). Scenario 11 still forces a browser without WebGPU,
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
