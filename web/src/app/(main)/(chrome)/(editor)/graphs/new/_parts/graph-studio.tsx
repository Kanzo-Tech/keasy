"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { MessageSquareOff, Play, Sparkles, XIcon } from "lucide-react";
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
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useHotkey,
} from "@kanzo-tech/ui";
import { Link, useRouter } from "@kanzo-tech/navigation/next";
import type { Diagnostic, Format } from "@fossil-lang/types";
import { $api, http, type Schemas } from "@/lib/api/client";
import { Boundary, Loading } from "@/components/boundary";
import { ModelStatus } from "@/components/model-status";
import { GraphOutput } from "@/components/graph-output";
import { ProblemView } from "@/components/problem-view";
import { settled } from "@/lib/api/settled";
import { type AssistantConversation, notFound, useAssistantConversation } from "@/lib/assistant-conversation";
import { usePreloadModel } from "@/lib/ai";
import { type StorageConnection, storageConnections } from "@/lib/connections";
import { folderHolder } from "@/lib/graphs";
import { type FieldProblem, fieldProblem, toastError } from "@/lib/errors";
import * as checker from "@/lib/fossil/checker";
import { type Program, programKey } from "@/lib/fossil/program";
import { sourcesOf } from "@/lib/examples";
import { nameProblem } from "@/lib/resource-name";
import { UnsavedChangesGuard } from "@/lib/ui/unsaved-changes-guard";
import { lower, WORDS } from "@/lib/vocabulary";
import { AssistantStart, AssistantThread } from "./assistant/assistant-chat";
import { EditChat } from "./assistant/edit-chat";
import type { Change } from "./assistant/tasks/edit";
import type { FossilProgram } from "@fossil-lang/wasm";
import { graphName, type Restored, restore } from "./assistant/conversation";
import { useAssistantSession } from "./assistant/session";
import { FindingsBadge } from "./findings-badge";
import { folderProblem, folderSlug } from "./folder";
import { useGraphEditorStore } from "./graph-editor-store";
import { everyFile } from "./sources";
import { type EditorApi, type Review, StudioEditor } from "./studio-editor";
import { useBuild } from "./use-build";
import { EditorHeader } from "@/app/(main)/(chrome)/(editor)/_parts/editor-header";

/** Quiet before the draft writes itself. Long enough that a pause in typing is
 *  a pause, short enough that leaving the tab does not lose a paragraph. */
const AUTOSAVE_MS = 1500;

/** The panels the editor's dock holds: the Assistant, for now the only one. */
type Panel = "assistant";

/**
 * **New graph**: one screen, Zed's — the program in the editor in the middle, the Assistant in a dock
 * beside it that opens and closes from the status bar, as Discover's dock does. Two ways in, to the
 * same screen: describe the data to the Assistant, which writes the program into the editor, or
 * write it yourself, with the Assistant waiting beside it. *Build graph* is in the header, and the
 * Assistant asks for it too, once it has written the program, as Claude asks before it acts.
 *
 * `?draft=<id>` opens a graph's draft; `?conversation=<id>` resumes a conversation with the
 * Assistant, or shows the one a graph was built from as it was built; `?new=` opens a clean one.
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

/** A `?draft=` that does not exist is not found, and nothing autosaves into it. */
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
  const kept = useAssistantConversation(opened);
  if (notFound(kept.problem)) return <Gone />;
  if (kept.problem !== undefined) return <ProblemView className="m-auto" error={kept.problem} />;
  if (kept.messages === undefined) {
    return (
      <Loading>
        <Spinner className="m-auto" />
      </Loading>
    );
  }
  return <Studio {...workspace} draft={draft} kept={kept} seed={restore(kept.messages)} />;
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
  kept,
  seed,
}: Workspace & { draft?: Schemas["Graph"]; kept: AssistantConversation; seed: Restored }) {
  // The model the Assistant answers with starts downloading as the screen opens.
  usePreloadModel();
  // Every graph the workspace lists, for the folder one of them writes to already.
  const graphs = settled($api.useSuspenseQuery("get", "/v1/graphs"));
  const store = useGraphEditorStore();
  const program = useMemo<Program>(() => ({ script: store.script, documents: store.documents }), [store.script, store.documents]);
  const { progress, build } = useBuild(program);
  const session = useAssistantSession({ connections, formats, kept, seed, build: progress });
  const { assistant, replies } = session;
  const sent = replies.about !== undefined;

  // Writing it yourself opens the editor without a first message to the Assistant.
  const [writing, setWriting] = useState(false);
  const started = !!draft || sent || writing;
  const [dock, setDock] = useState<Panel | null>("assistant");
  const [sizes, setSizes] = useState([64, 36]);
  useHotkey("mod+i", () => setDock((open) => (open ? null : "assistant")));
  // **Not now** on the plan: it stays there, and Build stays in the header.
  const [declined, setDeclined] = useState(false);

  // The name is edited in place; a blocker in it opens it for editing, which focuses it.
  const [naming, setNaming] = useState(false);
  const [findingsOpen, setFindingsOpen] = useState(false);
  const [editor, setEditor] = useState<EditorApi | null>(null);
  const [diagnostics, setDiagnostics] = useState<readonly Diagnostic[]>([]);
  const [saved, setSaved] = useState(true);

  // The draft's server id: the `?draft=` the editor arrived with, or the one the
  // first autosave minted, so later saves UPDATE it and Build submits it. A ref
  // beside the state, because a save chained behind another reads it after the
  // render that closed over it.
  const [draftId, setDraftId] = useState<string | null>(draft?.id ?? null);
  const draftIdRef = useRef(draftId);
  // The save in flight, which Build awaits to learn the draft's id; the armed
  // autosave, which Build disarms; and whether Build has begun, after which
  // nothing autosaves.
  const savingRef = useRef<Promise<string> | null>(null);
  const autosaveRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const submittingRef = useRef(false);
  // What the server refused on Build, keyed to the value it was about, so
  // editing that value clears it.
  const [refused, setRefused] = useState<(FieldProblem & { value: string }) | null>(null);

  const queryClient = useQueryClient();

  useEffect(() => {
    if (!draft) return;
    store.restoreDraft({ script: draft.script ?? "", documents: draft.documents ?? {} }, draft.name ?? "", draft.sink_connection, draft.folder ?? null);
    setSaved(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);

  useEffect(() => () => useGraphEditorStore.getState().reset(), []);

  // The Assistant writes the program into the editor: each program it writes — the first, and the
  // next when a decision changes — replaces the editor's.
  const mapped = assistant.mapped;
  useEffect(() => {
    if (mapped !== null) useGraphEditorStore.getState().setProgram(mapped);
  }, [mapped]);
  // Edited by hand since the Assistant wrote it, or never written by it: the editor's own, a draft.
  const own = mapped === null || programKey(mapped) !== programKey(program);

  // The conversation's id on the URL once it has a first message, so a reload resumes it. Whatever
  // else the URL carries stays.
  useEffect(() => {
    if (!sent) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("conversation") === kept.id) return;
    url.searchParams.set("conversation", kept.id);
    window.history.replaceState(null, "", url);
  }, [sent, kept.id]);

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
  // Unnamed, a graph is named for what it reads, as a document is for its first line.
  const suggested = sent ? graphName(assistant.files) : (sourcesOf({ script: store.script })[0] ?? "");
  const name = store.name.trim() || suggested;
  const folder = store.folder ?? folderSlug(name);
  const refusedOn = (field: string, value: string) =>
    refused?.field === field && refused.value === value ? refused.message : null;
  const nameError = (name ? nameProblem(name) : null) ?? refusedOn("name", name);
  // A folder another graph holds is said before Build, from the graphs already listed
  // (`folderHolder`); Build's own refusal (409, `data.field` "folder") still decides a race.
  // Never the graph this screen made: once built, it is the one writing there.
  const self = progress?.state === "building" || progress?.state === "done" ? (progress.graphId ?? undefined) : (draftIdRef.current ?? undefined);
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
      : assistant.writing
        ? { reason: "The Assistant is writing the program." }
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

  // Reads the store when it runs, not when it was armed: a save waits its turn
  // behind the one in flight, and sends what is there by then.
  const writeDraft = async (): Promise<string> => {
    const s = useGraphEditorStore.getState();
    const id = draftIdRef.current;
    const name = s.name.trim() && !nameProblem(s.name) ? s.name.trim() : undefined;
    const folder = s.folder ?? folderSlug(s.name);
    const body = { script: s.script, documents: { ...s.documents }, name, folder: folderProblem(folder) ? undefined : folder };
    if (id) {
      await http.PATCH("/v1/graphs/{id}", { params: { path: { id } }, body });
      return id;
    }
    if (!s.sinkConnectionId) throw new Error("Pick a destination before saving");
    const { data: created } = await http.POST("/v1/graphs", {
      body: { ...body, sink_connection: s.sinkConnectionId },
    });
    return created!.id;
  };

  const draftMutation = useMutation({
    mutationFn: () => {
      // The id lands in the chain itself: Build awaits this promise, and `onSuccess` runs later.
      const run = (savingRef.current ?? Promise.resolve())
        // eslint-disable-next-line no-restricted-syntax -- the last save toasted its own failure
        .catch(() => undefined)
        .then(writeDraft)
        .then((id) => (draftIdRef.current = id));
      savingRef.current = run;
      return run;
    },
    meta: { failure: "Failed to save draft", invalidates: ["/v1/graphs"] },
    onSuccess: (id) => {
      setDraftId(id);
      setSaved(true);
    },
  });

  const save = draftMutation.mutate;
  // A program the Assistant wrote is kept in its conversation; one written or changed by hand is a
  // draft of its own, saved as it is typed.
  const savable = own && !!store.script.trim() && (!!draftId || !!destination);

  // The dependency is the CONTENT, not the callback: on a stable `[save]` this
  // would run once at mount and never again, and the strip would say "draft
  // saved" from the first second through every edit after it.
  useEffect(() => {
    if (!savable || submittingRef.current) return;
    setSaved(false);
    autosaveRef.current = setTimeout(() => {
      if (!submittingRef.current) save();
    }, AUTOSAVE_MS);
    return () => clearTimeout(autosaveRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store.script, store.documents, store.name, store.folder]);

  // ── Building ────────────────────────────────────────────────────────────

  /** The draft as it stands now, saved: what Build submits. */
  const submitDraft = async (): Promise<string> => {
    clearTimeout(autosaveRef.current);
    // eslint-disable-next-line no-restricted-syntax -- a failed save toasted itself; the save below sends the script anyway
    await savingRef.current?.catch(() => undefined);
    const id = await writeDraft();
    submittingRef.current = true;
    draftIdRef.current = id;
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
    const output = { name, folder, sink: destination ?? undefined };
    if (own || draftIdRef.current) return build({ ...output, draft: submitDraft });
    try {
      build({ ...output, conversation: await session.keep(), onMade: (id) => (draftIdRef.current = id) });
    } catch (error) {
      toastError(error, "The conversation could not be saved, so the graph was not built");
    }
  };

  // A refusal of the name or the folder is said beside the name; the draft takes the edits again.
  useEffect(() => {
    if (progress?.state !== "failed") return;
    submittingRef.current = false;
    const problem = fieldProblem(progress.problem);
    if (problem?.field === "folder") setRefused({ ...problem, value: folder });
    else if (problem?.field === "name") setRefused({ ...problem, value: name });
    if (problem) setNaming(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the failure, once
  }, [progress]);

  const dirty = !saved && !building && !built;

  // ── Changes the Assistant makes ─────────────────────────────────────────

  // The program open in fossil, the one the editor checks: the Assistant asks fossil to change it.
  const [fossilProgram, setFossilProgram] = useState<FossilProgram | null>(null);
  useEffect(() => {
    let alive = true;
    void checker.graphProgram(store.documents).then((p) => alive && setFossilProgram(p), () => undefined);
    return () => {
      alive = false;
    };
  }, [store.documents]);
  // A change arrives as the editor's text, with the program before it under review as a diff.
  const [review, setReview] = useState<Review | null>(null);
  const [toReview, setToReview] = useState(0);
  const onChange = useCallback((change: Change) => {
    setToReview(change.textEdits.length);
    setReview({ original: change.original, onChunks: (n) => (n === 0 ? setReview(null) : setToReview(n)) });
    useGraphEditorStore.getState().setScript(change.text);
  }, []);
  const onRestore = useCallback((program: string) => {
    setReview(null);
    useGraphEditorStore.getState().setScript(program);
  }, []);
  const script = useCallback(() => useGraphEditorStore.getState().script, []);
  // The conversation that writes the program holds the dock until it has: then the dock asks for changes.
  const creating = sent && (assistant.writing || mapped === null);
  const thread = (
    <AssistantThread
      blocked={built ? null : (blocker?.reason ?? null)}
      build={progress}
      closed={kept.built}
      declined={declined}
      destination={destination ? `@${destination}/${folder}/` : null}
      onBuild={() => void buildGraph()}
      onDecline={() => setDeclined(true)}
      session={session}
    />
  );

  // ── Before anything is written ──────────────────────────────────────────

  if (!started) return <AssistantStart onWrite={() => setWriting(true)} session={session} />;

  const back = draft ? { href: `/graphs/${draft.id}`, label: `Back to the ${lower(WORDS.graph)}` } : { href: "/graphs", label: `Back to ${lower(WORDS.graphs)}` };
  const open = dock !== null;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <EditorHeader
        back={back}
        name={{
          value: store.name,
          onValueChange: store.setName,
          placeholder: suggested || `Unnamed ${lower(WORDS.graph)}`,
          invalid: !!nameError || !!folderError,
          edit: naming,
          onEditChange: setNaming,
        }}
      >
        {/* A disabled button takes no pointer, so the press lands on the wrapper, which shows
            where the blocker is fixed. */}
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

      <Resizable
        className="min-h-0 flex-1"
        onCollapse={() => setDock(null)}
        // A collapse is not a width to come back to.
        onResize={(d) => d.size[1] > 0 && setSizes(d.size)}
        panels={[
          { id: "editor", minSize: 40 },
          { id: "dock", minSize: 24, collapsible: true, collapsedSize: 0 },
        ]}
        size={open ? sizes : [100, 0]}
      >
        <ResizablePanel className="flex min-w-0 flex-col overflow-hidden" id="editor">
          <StudioEditor
            documents={store.documents}
            files={files}
            onDiagnostics={setDiagnostics}
            onEditor={setEditor}
            onProgramChange={store.setScript}
            program={store.script}
            rail={null}
            review={review}
          />
        </ResizablePanel>
        <ResizableResizeTrigger hidden={!open} id="editor:dock" withHandle />
        <ResizablePanel className="flex min-h-0 min-w-0 flex-col" id="dock">
          {open && (
            <ShellAside aria-label="Assistant" className="size-full min-h-0 border-s-0 bg-card" side="end">
              <ShellHeader className="min-h-9 flex-row items-center gap-2 px-3 py-1">
                <span className="shrink-0 font-medium text-sm">Assistant</span>
                <div className="-me-1 ms-auto flex items-center gap-1.5">
                  <ModelStatus loading={false} />
                  <Button aria-label="Close panel" onClick={() => setDock(null)} size="icon-sm" variant="ghost">
                    <XIcon />
                  </Button>
                </div>
              </ShellHeader>
              {creating || !fossilProgram ? (
                thread
              ) : (
                <EditChat empty={sent ? thread : undefined} onChange={onChange} onRestore={onRestore} program={fossilProgram} script={script} />
              )}
            </ShellAside>
          )}
        </ResizablePanel>
      </Resizable>

      <ShellFooter className="h-8 flex-row items-center gap-3 px-2 text-muted-foreground text-xs">
        <FindingsBadge
          findings={diagnostics}
          onOpenChange={setFindingsOpen}
          onSelect={(f) => editor?.reveal(f.range.start.line, f.range.start.character)}
          open={findingsOpen}
        />
        {review && <span className="shrink-0">{toReview === 1 ? "1 change to review" : `${toReview} changes to review`}</span>}
        <span className="truncate">{statusOf({ building, built, writing: assistant.writing, saving: draftMutation.isPending, saved, own })}</span>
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

      {/* The editor and its dock want the width, as Discover does: the sidebar collapses while they
          are shown, and the person's own preference returns when they leave. */}
      <SidebarIntent collapsed />
      <UnsavedChangesGuard dirty={dirty} />
    </div>
  );
}

/** What the status bar says of the program: written, saved, built. */
function statusOf(s: { building: boolean; built: boolean; writing: boolean; saving: boolean; saved: boolean; own: boolean }): string {
  if (s.building) return "Building the graph…";
  if (s.built) return "Built · up to date";
  if (s.writing) return "The Assistant is writing…";
  if (!s.own) return "Kept in the conversation";
  if (s.saving) return "Saving…";
  return s.saved ? "Draft saved" : "Unsaved changes";
}
