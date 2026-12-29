"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { MessageSquareOff, Play, Plus, Sparkles, XIcon } from "lucide-react";
import {
  Button,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyIndicator,
  EmptyRoot,
  EmptyTitle,
  Resizable,
  ResizablePanel,
  ResizableResizeTrigger,
  ShellAside,
  ShellDockItem,
  ShellDockSwitcher,
  ShellFooter,
  ShellHeader,
  Show,
  SidebarIntent,
  Spinner,
  Kbd,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useHotkey,
} from "@kanzo-tech/ui";
import { Link, useRouter } from "@kanzo-tech/navigation/next";
import type { Diagnostic, Format } from "@fossil-lang/types";
import { $api, http, type Schemas } from "@/lib/api/client";
import { Boundary, Loading } from "@/components/boundary";
import { GraphOutput } from "@/components/graph-output";
import { ProblemView } from "@/components/problem-view";
import { settled } from "@/lib/api/settled";
import { type AssistantConversation, notFound, useAssistantConversation } from "@/lib/assistant-conversation";
import { type StorageConnection, storageConnections } from "@/lib/connections";
import { folderHolder } from "@/lib/graphs";
import { type FieldProblem, fieldProblem, toastError } from "@/lib/errors";
import * as checker from "@/lib/fossil/checker";
import type { Program } from "@/lib/fossil/program";
import { sourcesOf } from "@/lib/examples";
import { nameProblem } from "@/lib/resource-name";
import { UnsavedChangesGuard } from "@/lib/ui/unsaved-changes-guard";
import { lower, WORDS } from "@/lib/vocabulary";
import { AssistantChat } from "./assistant/assistant-chat";
import type { Change } from "./assistant/tasks/agent";
import type { FossilProgram } from "@fossil-lang/wasm";
import { FindingsBadge } from "./findings-badge";
import { folderProblem, folderSlug } from "./folder";
import { useGraphEditorStore } from "./graph-editor-store";
import { everyFile } from "./sources";
import { type EditorApi, type Review, StudioEditor } from "./studio-editor";
import { useBuild } from "./use-build";
import { EditorHeader } from "@/app/(main)/(chrome)/(editor)/_parts/editor-header";

/** Quiet before the draft writes itself. Long enough that a pause in typing is
 *  a pause, short enough that leaving the tab does not lose a paragraph. */

/** The panels the editor's dock holds: the Assistant, for now the only one. */
type Panel = "assistant";

/**
 * **New graph**: one screen, Zed's — the program in the editor in the middle, the Assistant in a dock
 * beside it that opens and closes from the status bar, as Discover's dock does. The program is
 * written in the editor, by hand or by the Assistant, from nothing or from what is there; what the
 * Assistant writes arrives as a diff to keep or undo. *Build graph* is in the header.
 *
 * `?draft=<id>` opens a graph's draft; `?conversation=<id>` resumes a conversation with the
 * Assistant; `?new=` opens a clean one.
 */
export function GraphStudioPage() {
  return (
    <Boundary
      fallback={
        <Loading>
          <Spinner className="m-auto" />
        </Loading>
      }
    >
      <Loaded />
    </Boundary>
  );
}

function Loaded() {
  const all = settled($api.useSuspenseQuery("get", "/v1/connections"));
  const connections = useMemo(() => storageConnections(all), [all]);
  const formats = settled(useSuspenseQuery(checker.formatsQuery));
  const params = useSearchParams();
  const draft = params.get("draft");
  // `new` is a graph started from the page of another (*Start a new graph*): the same route, opened clean.
  // So is New graph — a bare `/graphs/new` — reached from a conversation's URL: the route stays
  // mounted, and without a new key it would go on with the conversation it read first.
  const conversation = params.get("conversation");
  const [prev, setPrev] = useState(conversation);
  const [left, setLeft] = useState(0);
  if (conversation !== prev) {
    setPrev(conversation);
    if (conversation === null) setLeft((n) => n + 1);
  }
  const key = `${params.get("new") ?? ""}:${left}`;
  return draft ? (
    <StoredDraft connections={connections} formats={formats} id={draft} />
  ) : (
    <Opened connections={connections} formats={formats} key={key} />
  );
}

interface Workspace {
  connections: readonly StorageConnection[];
  formats: readonly Format[];
}

/** A `?draft=` that does not exist is not found, and nothing is saved into it. */
function StoredDraft({ id, ...workspace }: Workspace & { id: string }) {
  const draft = settled($api.useSuspenseQuery("get", "/v1/graphs/{id}", { params: { path: { id } } }));
  return <Opened {...workspace} draft={draft.status === "draft" ? draft : undefined} />;
}

/** The conversation `?conversation=` names — or a new one — read, then the screen opens where it stood. */
function Opened({ draft, ...workspace }: Workspace & { draft?: Schemas["Graph"] }) {
  // Read once: the conversation's id is written back to the URL as it is saved, and that is not a
  // conversation to open again.
  const params = useSearchParams();
  const [opened] = useState(() => params.get("conversation"));
  const conversation = useAssistantConversation(opened);
  if (notFound(conversation.problem)) return <Gone />;
  if (conversation.problem !== undefined) return <ProblemView className="m-auto" error={conversation.problem} />;
  if (conversation.pending) {
    return (
      <Loading>
        <Spinner className="m-auto" />
      </Loading>
    );
  }
  return <Studio {...workspace} conversation={conversation} draft={draft} />;
}

/** A `?conversation=` that is not kept — deleted, or its workspace seeded again — and the way on. */
function Gone() {
  return (
    <EmptyRoot>
      <EmptyHeader>
        <EmptyIndicator variant="icon">
          <MessageSquareOff />
        </EmptyIndicator>
        <EmptyTitle asChild>
          <h1>Conversation not found</h1>
        </EmptyTitle>
        <EmptyDescription>This conversation with the Assistant no longer exists.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button asChild size="sm">
          <Link href="/graphs/new">New {lower(WORDS.graph)}</Link>
        </Button>
      </EmptyContent>
    </EmptyRoot>
  );
}

function Studio({
  connections,
  formats,
  draft,
  conversation,
}: Workspace & { draft?: Schemas["Graph"]; conversation: AssistantConversation }) {
  // Every graph the workspace lists, for the folder one of them writes to already.
  const graphs = settled($api.useSuspenseQuery("get", "/v1/graphs"));
  const store = useGraphEditorStore();
  const program = useMemo<Program>(() => ({ script: store.script, documents: store.documents }), [store.script, store.documents]);
  const { progress, build } = useBuild(program);
  const [dock, setDock] = useState<Panel | null>("assistant");
  const [sizes, setSizes] = useState([64, 36]);
  useHotkey("mod+i", () => setDock((open) => (open ? null : "assistant")));

  // The name is edited in place; a blocker in it opens it for editing, which focuses it.
  const [naming, setNaming] = useState(false);
  const [findingsOpen, setFindingsOpen] = useState(false);
  const [editor, setEditor] = useState<EditorApi | null>(null);
  const [diagnostics, setDiagnostics] = useState<readonly Diagnostic[]>([]);
  // The program's files still being read: until they are, no column is checked and nothing says valid.
  const [reading, setReading] = useState(false);
  const onDiagnostics = useCallback((rows: readonly Diagnostic[], state: { reading: boolean }) => {
    setDiagnostics(rows);
    setReading(state.reading);
  }, []);
  // What was saved last, as one string: the program is unsaved while the store says otherwise.
  const [savedAs, setSavedAs] = useState(() => snapshot(useGraphEditorStore.getState()));

  // The draft's server id: the `?draft=` the editor arrived with, or the one the
  // first save minted, so later saves UPDATE it and Build submits it. A ref
  // beside the state, because a save chained behind another reads it after the
  // render that closed over it.
  const [draftId, setDraftId] = useState<string | null>(draft?.id ?? null);
  const draftIdRef = useRef(draftId);
  // The save in flight, which the next save and Build wait behind, so two never mint two drafts.
  const savingRef = useRef<Promise<string> | null>(null);
  // What the server refused on Build, keyed to the value it was about, so
  // editing that value clears it.
  const [refused, setRefused] = useState<(FieldProblem & { value: string }) | null>(null);

  const queryClient = useQueryClient();

  useEffect(() => {
    if (!draft) return;
    store.restoreDraft({ script: draft.script ?? "", documents: draft.documents ?? {} }, draft.name ?? "", draft.sink_connection, draft.folder ?? null);
    setSavedAs(snapshot(useGraphEditorStore.getState()));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);

  useEffect(() => () => useGraphEditorStore.getState().reset(), []);

  // The conversation's id on the URL once it has a first message, so a reload resumes it. Whatever
  // else the URL carries stays.
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    if (!asked) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("conversation") === conversation.id) return;
    url.searchParams.set("conversation", conversation.id);
    window.history.replaceState(null, "", url);
  }, [asked, conversation.id]);

  // Every graph lands in a sink. With one in the workspace there is nothing to
  // choose, so it is chosen.
  const sinks = useMemo(() => connections.filter((c) => c.direction === "sink"), [connections]);
  const sources = useMemo(() => connections.filter((c) => c.direction !== "sink"), [connections]);
  const files = useCallback(() => everyFile(queryClient, sources, formats), [queryClient, sources, formats]);
  useEffect(() => {
    if (sinks.length === 1 && !useGraphEditorStore.getState().sinkConnectionId) {
      store.setSinkConnectionId(sinks[0].name);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sinks]);
  const destination = store.sinkConnectionId;
  // A folder another graph holds is said before Build, from the graphs already listed
  // (`folderHolder`); Build's own refusal (409, `data.field` "folder") still decides a race.
  // Never the graph this screen made: once built, it is the one writing there.
  const self = progress?.state === "building" || progress?.state === "done" ? (progress.graphId ?? undefined) : (draftIdRef.current ?? undefined);
  // Unnamed, a graph is named for what it reads, as a document is for its first line — and, as a
  // file manager names a second copy, numbered past the names whose folder another graph holds:
  // a suggestion that collides was a Build disabled by a name nobody typed (2026-12-29).
  const read = sourcesOf({ script: store.script })[0] ?? "";
  const suggested = read && destination ? freeName(read, (n) => !folderHolder(graphs, destination, folderSlug(n), self)) : read;
  const name = store.name.trim() || suggested;
  const folder = store.folder ?? folderSlug(name);
  const refusedOn = (field: string, value: string) =>
    refused?.field === field && refused.value === value ? refused.message : null;
  const nameError = (name ? nameProblem(name) : null) ?? refusedOn("name", name);
  const holder = destination ? folderHolder(graphs, destination, folder, self) : undefined;
  const folderError =
    folderProblem(folder) ?? (holder ? `is where "${holder.name ?? holder.id}" writes already.` : null) ?? refusedOn("folder", folder);

  const errors = diagnostics.filter((d) => d.severity === 1).length;
  const building = progress?.state === "building";
  const built = progress?.state === "done";

  // What stands in Build's way, first thing first: the words its tooltip says,
  // and where pressing it takes the editor to fix it.
  const blocker: { reason: string; show?: () => void } | null = built
    ? { reason: "Built and up to date: change the program to build again." }
    : !store.script.trim()
      ? { reason: "Write the program first." }
      : reading
        ? { reason: "Reading the files' columns…" }
        : errors > 0
          ? {
              reason: `Fix the program's ${errors === 1 ? "error" : `${errors} errors`} first.`,
              show: () => setFindingsOpen(true),
            }
          : nameError
            ? { reason: `Fix the ${lower(WORDS.graph)}'s name: ${nameError}`, show: () => setNaming(true) }
            : !destination
              ? { reason: "Pick where the graph lands, in the status bar." }
              : folderError
                ? { reason: `Rename the ${lower(WORDS.graph)}: its folder ${folderError}`, show: () => setNaming(true) }
                : null;

  // ── Saving ──────────────────────────────────────────────────────────────

  // Reads the store when it runs: a save waits its turn behind the one in flight, and sends what is
  // there by then — and that is what is then saved.
  const writeDraft = async (): Promise<string> => {
    const s = useGraphEditorStore.getState();
    const written = snapshot(s);
    const id = draftIdRef.current;
    const name = s.name.trim() && !nameProblem(s.name) ? s.name.trim() : undefined;
    const folder = s.folder ?? folderSlug(s.name);
    const body = { script: s.script, documents: { ...s.documents }, name, folder: folderProblem(folder) ? undefined : folder };
    if (id) {
      await http.PATCH("/v1/graphs/{id}", { params: { path: { id } }, body });
    } else {
      if (!s.sinkConnectionId) throw new Error("Pick a destination before saving");
      const { data: created } = await http.POST("/v1/graphs", {
        body: { ...body, sink_connection: s.sinkConnectionId },
      });
      draftIdRef.current = created!.id;
    }
    setSavedAs(written);
    return draftIdRef.current!;
  };

  const draftMutation = useMutation({
    mutationFn: () => {
      // The id lands in the chain itself: Build awaits this promise, and `onSuccess` runs later.
      const run = (savingRef.current ?? Promise.resolve())
        // eslint-disable-next-line no-restricted-syntax -- the last save toasted its own failure
        .catch(() => undefined)
        .then(writeDraft);
      savingRef.current = run;
      return run;
    },
    meta: { failure: "Failed to save draft", invalidates: ["/v1/graphs"] },
    onSuccess: (id) => setDraftId(id),
  });

  // Saved when asked, as Zed saves a buffer: ⌘S or Save. Nothing saves on its own, and leaving with
  // unsaved changes asks first (`UnsavedChangesGuard`). The Assistant's conversation is not the
  // draft: it is kept after each reply (`lib/assistant-conversation.ts`), as Zed keeps a thread.
  const unsaved = snapshot(store) !== savedAs;
  const savable = unsaved && !!store.script.trim() && (!!draftId || !!destination) && !draftMutation.isPending;
  const mutate = draftMutation.mutate;
  const save = useCallback(() => savable && mutate(), [savable, mutate]);
  // Outside the editor; in it, its own keymap (`StudioEditor`'s `onSave`), since a key typed in an
  // editable region is the region's.
  useHotkey("mod+s", () => save());

  // ── Building ────────────────────────────────────────────────────────────

  /** The draft as it stands now, saved: what Build submits. */
  const submitDraft = async (): Promise<string> => {
    // eslint-disable-next-line no-restricted-syntax -- a failed save toasted itself; the save below sends the script anyway
    await savingRef.current?.catch(() => undefined);
    const id = await writeDraft();
    setDraftId(id);
    return id;
  };

  // The draft becomes the graph, in place and under its id (Linear's draft becoming the issue), and
  // is run here; a program only the Assistant wrote becomes a graph that names its conversation.
  // A build asked for here goes on to the graph's summary as soon as the graph exists: the run is this
  // tab's and outlives the page, and the summary shows it running, then what it wrote. There is no
  // *Open in Discover* to wait for here, in the header or on the plan.
  const router = useRouter();
  const askedRef = useRef(false);
  const createdId = progress?.state === "building" || progress?.state === "done" ? progress.graphId : null;
  useEffect(() => {
    if (askedRef.current && createdId) router.push(`/graphs/${createdId}`);
  }, [createdId, router]);

  const buildGraph = async () => {
    if (blocker) return blocker.show?.();
    askedRef.current = true;
    build({ name, folder, sink: destination ?? undefined, draft: submitDraft });
  };

  // A refusal of the name or the folder is said beside the name; the draft takes the edits again.
  // Anything else is said too, never swallowed: a Build that did nothing visible was a press that
  // seemed lost (2026-12-29). A program fossil refuses opens Findings, where its errors are.
  useEffect(() => {
    if (progress?.state !== "failed") return;
    const problem = fieldProblem(progress.problem);
    if (problem?.field === "folder") setRefused({ ...problem, value: folder });
    else if (problem?.field === "name") setRefused({ ...problem, value: name });
    if (problem) return setNaming(true);
    if (isAbort(progress.problem)) return;
    toastError(progress.problem, "The graph was not built");
    if (isProgramProblem(progress.problem)) setFindingsOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the failure, once
  }, [progress]);

  const dirty = unsaved && !building && !built;

  // ── Changes the Assistant makes ─────────────────────────────────────────

  // The Assistant's own program open in fossil, with the documents the editor's keeps.
  const [fossilProgram, setFossilProgram] = useState<FossilProgram | null>(null);
  useEffect(() => {
    let alive = true;
    void checker.assistantProgram(store.documents).then((p) => alive && setFossilProgram(p), () => undefined);
    return () => {
      alive = false;
    };
  }, [store.documents]);
  // A change arrives as the editor's text, with the program before it under review as a diff.
  const [review, setReview] = useState<Review | null>(null);
  const [toReview, setToReview] = useState(0);
  // A conversation with nothing in it has nothing to start again from: New conversation waits for a message.
  const [started, setStarted] = useState(false);
  // New graph opens on the Assistant alone, large, as it did before the editor (Claude's own opening):
  // the files, the examples, and the way to write the program by hand. The first message, or that way,
  // opens the editor beside it; it is the same chat in the same place, so a reply under way goes on.
  const [writing, setWriting] = useState(false);
  const opening = !draft && !conversation.resumed && !started && !writing && store.script.trim() === "";
  const onChange = useCallback((change: Change) => {
    setAsked(true);
    setToReview(1);
    setReview({ original: change.original, onChunks: (n) => (n === 0 ? setReview(null) : setToReview(n)) });
    useGraphEditorStore.getState().setScript(change.text);
  }, []);
  const onRestore = useCallback((program: string) => {
    setReview(null);
    useGraphEditorStore.getState().setScript(program);
  }, []);
  // The whole change at once, as Zed's agent panel offers above its message editor beside each chunk's
  // own in the editor: kept, the diff goes and the text stays; undone, the program is what it was.
  const keepAll = useCallback(() => setReview(null), []);
  const undoAll = useCallback(() => review && onRestore(review.original), [review, onRestore]);
  const script = useCallback(() => useGraphEditorStore.getState().script, []);
  const back = draft ? { href: `/graphs/${draft.id}`, label: `Back to the ${lower(WORDS.graph)}` } : { href: "/graphs", label: `Back to ${lower(WORDS.graphs)}` };
  const open = dock !== null;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {!opening && (
      <EditorHeader
        back={back}
        name={{
          value: store.name,
          onValueChange: store.setName,
          placeholder: suggested || `Unnamed ${lower(WORDS.graph)}`,
          error: nameError ?? (folderError ? `Its folder ${folderError}` : null),
          edit: naming,
          onEditChange: setNaming,
        }}
      >
        {/* A disabled button takes no pointer, so the press lands on the wrapper, which shows
            where the blocker is fixed. */}
        <Button disabled={!savable} onClick={save} size="sm" variant="outline">
          Save
          <Kbd>⌘S</Kbd>
        </Button>
        <Tooltip disabled={!blocker || building}>
          <TooltipTrigger asChild>
            <span
              className="inline-flex"
              onClick={() => blocker?.show?.()}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") blocker?.show?.();
              }}
              role="presentation"
              tabIndex={blocker ? 0 : undefined}
            >
              <Button disabled={!!blocker || building} onClick={() => void buildGraph()} size="sm">
                <Show fallback={<Play />} when={building}>
                  <Spinner />
                </Show>
                Build graph
              </Button>
            </span>
          </TooltipTrigger>
          <TooltipContent>{blocker?.reason}</TooltipContent>
        </Tooltip>
      </EditorHeader>
      )}

      <Resizable
        className="min-h-0 flex-1"
        onCollapse={() => setDock(null)}
        // A collapse is not a width to come back to.
        onResize={(d) => d.size[1] > 0 && setSizes(d.size)}
        panels={[
          { id: "editor", minSize: 40, collapsible: true, collapsedSize: 0 },
          { id: "dock", minSize: 24, collapsible: true, collapsedSize: 0 },
        ]}
        size={opening ? [0, 100] : open ? sizes : [100, 0]}
      >
        <ResizablePanel className="flex min-w-0 flex-col overflow-hidden" id="editor">
          <StudioEditor
            documents={store.documents}
            files={files}
            onDiagnostics={onDiagnostics}
            onEditor={setEditor}
            onProgramChange={store.setScript}
            onSave={save}
            program={store.script}
            rail={null}
            review={review}
          />
        </ResizablePanel>
        <ResizableResizeTrigger hidden={!open || opening} id="editor:dock" withHandle />
        <ResizablePanel className="flex min-h-0 min-w-0 flex-col" id="dock">
          {(open || opening) && (
            <ShellAside aria-label="Assistant" className={opening ? "size-full min-h-0 justify-center gap-6 overflow-auto border-s-0 px-4 py-8" : "size-full min-h-0 border-s-0 bg-card"} side="end">
              {opening ? (
                <h2 className="text-center font-semibold text-2xl tracking-tight">What would you like to explore?</h2>
              ) : (
              <ShellHeader className="min-h-9 flex-row items-center gap-2 px-3 py-1">
                <span className="shrink-0 font-medium text-sm">Assistant</span>
                <div className="-me-1 ms-auto flex items-center gap-1.5">
                  {/* Zed's New Thread: the program stays, the conversation starts again; the one before stays kept. */}
                  <Button aria-label="New conversation" disabled={!started} onClick={conversation.restart} size="icon-sm" variant="ghost">
                    <Plus />
                  </Button>
                  <Button aria-label="Close panel" onClick={() => setDock(null)} size="icon-sm" variant="ghost">
                    <XIcon />
                  </Button>
                </div>
              </ShellHeader>
              )}
              {fossilProgram ? (
                <AssistantChat
                  key={conversation.id}
                  connections={connections}
                  conversation={conversation.kept}
                  formats={formats}
                  onChange={onChange}
                  onRestore={onRestore}
                  onStarted={setStarted}
                  opening={opening}
                  pending={
                    review && (
                      <div className="flex items-center gap-2 border-t px-3 py-1.5 text-sm">
                        <span className="truncate">{toReview === 1 ? "1 change to review" : `${toReview} changes to review`}</span>
                        <span className="ms-auto" />
                        <Button onClick={undoAll} size="sm" variant="ghost">
                          Undo all
                        </Button>
                        <Button onClick={keepAll} size="sm" variant="outline">
                          Keep all
                        </Button>
                      </div>
                    )
                  }
                  program={fossilProgram}
                  script={script}
                />
              ) : (
                <Spinner className="m-auto" />
              )}
              {opening && (
                <p className="text-center text-muted-foreground text-sm">
                  Or{" "}
                  <Button className="h-auto p-0" onClick={() => setWriting(true)} variant="link">
                    write the program yourself
                  </Button>
                  , or{" "}
                  <Button asChild className="h-auto p-0" variant="link">
                    <Link href="/graphs/new/import">import RDF files as they are</Link>
                  </Button>
                  .
                </p>
              )}
            </ShellAside>
          )}
        </ResizablePanel>
      </Resizable>

      {!opening && (
      <ShellFooter className="h-8 flex-row items-center gap-3 px-2 text-muted-foreground text-xs">
        <FindingsBadge
          findings={diagnostics}
          reading={reading}
          onOpenChange={setFindingsOpen}
          onSelect={(f) => editor?.reveal(f.range.start.line, f.range.start.character)}
          open={findingsOpen}
        />
        <span className="truncate">{statusOf({ building, built, saving: draftMutation.isPending, unsaved: dirty })}</span>
        <span className="ms-auto" />
        <GraphOutput
          folder={folder}
          invalid={!!folderError}
          onSink={(sink) => store.setSinkConnectionId(sink)}
          sink={destination}
          sinks={sinks}
        />
        {/* Pressing the open panel's icon again collapses the dock. */}
        <ShellDockSwitcher aria-label="Panels" onValueChange={setDock} value={dock}>
          <ShellDockItem icon={Sparkles} label="Assistant (⌘I)" value="assistant" />
        </ShellDockSwitcher>
      </ShellFooter>
      )}

      {/* The editor and its dock want the width, as Discover does: the sidebar collapses while they
          are shown, and the person's own preference returns when they leave. */}
      <SidebarIntent collapsed />
      <UnsavedChangesGuard dirty={dirty} />
    </div>
  );
}

/** What a save writes, as one string to tell whether the editor still holds it. */
function snapshot(s: { script: string; documents: Readonly<Record<string, string>>; name: string; folder: string | null }): string {
  return JSON.stringify([s.script, Object.entries(s.documents).sort(([a], [b]) => (a < b ? -1 : 1)), s.name, s.folder]);
}

/** What the status bar says of the program: building, built, saving, or unsaved. Saved says nothing. */
function statusOf(s: { building: boolean; built: boolean; saving: boolean; unsaved: boolean }): string {
  if (s.building) return "Building the graph…";
  if (s.built) return "Built · up to date";
  if (s.saving) return "Saving…";
  return s.unsaved ? "Unsaved changes" : "";
}

/** A build the person stopped: nothing to say. */
const isAbort = (cause: unknown) => cause instanceof DOMException && cause.name === "AbortError";

/** A failure that is the program's, whose rows Findings lists: fossil refused to compile it, or a source of it. */
const isProgramProblem = (cause: unknown) => {
  const code = (cause as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^(run\/does-not-compile|source\/|name\/|type\/|shape\/|document\/|provider\/|identity\/|storage\/)/.test(code);
};

/** `base`, or the first of `base 2`, `base 3`, … that is `free`. */
const freeName = (base: string, free: (name: string) => boolean) => {
  for (let n = 1; n < 100; n++) {
    const name = n === 1 ? base : `${base} ${n}`;
    if (free(name)) return name;
  }
  return base;
};
