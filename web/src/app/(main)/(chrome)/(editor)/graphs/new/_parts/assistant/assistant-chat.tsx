"use client";

import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { UIMessage } from "ai";
import type { Format } from "@fossil-lang/types";
import type { FossilProgram } from "@fossil-lang/wasm";
import { Chat, Checkpoint, CheckpointIcon, CheckpointTrigger, type KeptChatOptions, Source, ToolInput, ToolOutput, type ToolPart, useTransportChat } from "@kanzo-tech/ai";
import { Button, Spinner, Tooltip, TooltipContent, TooltipTrigger } from "@kanzo-tech/ui";
import { BookMarked, FileText } from "lucide-react";
import { unifiedMergeView } from "@codemirror/merge";
import { CodeEditor } from "@kanzo-tech/ui/editor";
import { useModel, useWorkspaceModel } from "@/lib/ai";
import { checkOn } from "@/lib/fossil/check";
import { engine } from "@kanzo-tech/mosaic/engine";
import type { StorageConnection } from "@/lib/connections";
import { EXAMPLE_DATA, EXAMPLE_SHAPES, EXAMPLES } from "@/lib/examples";
import { toastError } from "@/lib/errors";
import { ModelPicker, type PickedModel } from "@/components/model-picker";
import { ModelStatus } from "@/components/model-status";
import { connectionNode, type SourceBranch, type SourceFile, type SourceNode } from "../sources";
import { listChildren } from "../use-sources";
import { contextReader } from "./read";
import { AddFiles, SourceBar } from "./source-bar";
import { assistantTransport, type Change, type Check, type Files, type Written } from "./tasks/agent";

/** The change a message carries, when the agent wrote one fossil checked clean. */
const changeOf = (message: UIMessage): Change | undefined =>
  message.parts.flatMap((p) => (p.type === "data-change" ? [(p as { data: Change }).data] : []))[0];

/** The request a message answers: the person's message before it. */
const requestOf = (message: UIMessage, messages: readonly UIMessage[]) => {
  const before = messages[messages.indexOf(message) - 1];
  return (before?.parts ?? []).flatMap((p) => (p.type === "text" ? [p.text] : [])).join(" ");
};

/** «los nombres de las monturas…»: a request, short enough for a checkpoint's line. */
const quoted = (request: string) => `“${request.length > 32 ? `${request.slice(0, 32).trimEnd()}…` : request}”`;

/**
 * The line that reads a picked file. A vocabulary's imports its shapes by name, which only its text
 * says: the agent reads the document and writes the names over `Shape`, as a person does after `@`.
 */
const lineOf = (f: SourceFile) => (f.vocabulary ? `type { Shape } := io.${f.reader}("${f.reference}")` : f.line);

/**
 * The program a `write` step changed: the one the step before it in the same answer wrote, or, for
 * the first, the program the request was sent over — known from the change the answer made. An
 * answer that made none has no first program to tell, and its first step is drawn whole.
 */
const beforeOf = (id: string, messages: readonly UIMessage[]): string | undefined => {
  for (const message of messages) {
    const writes = message.parts.filter((p) => p.type === "tool-write") as unknown as ToolPart[];
    const at = writes.findIndex((p) => p.toolCallId === id);
    if (at < 0) continue;
    if (at > 0) return (writes[at - 1].input as { program?: string } | undefined)?.program;
    return changeOf(message)?.original;
  }
  return undefined;
};

/** The diff only, as Zed's agent panel draws an edit: what changed, with a little of what did not around it. */
const diffOf = (original: string) => [unifiedMergeView({ original, mergeControls: false, collapseUnchanged: { margin: 2, minSize: 4 } })];

/** A `write` step, opened: what it changed in the program, and what fossil said of it. */
const writeStep = (messages: readonly UIMessage[]) =>
  function WriteStep(part: ToolPart) {
    const written = part.state === "output-available" ? (part.output as Written) : undefined;
    const program = (part.input as { program?: string } | undefined)?.program ?? "";
    const before = beforeOf(part.toolCallId, messages);
    return (
      <>
        <ToolInput label={before === undefined ? "Program" : "Change"}>
          {before === undefined ? (
            <pre className="overflow-x-auto font-mono text-xs">{program}</pre>
          ) : (
            <CodeEditor chrome={false} extensions={diffOf(before)} readOnly value={program} wrap={false} />
          )}
        </ToolInput>
        <ToolOutput label="fossil">
          {written && ("ok" in written ? "Checked: no errors" : <p className="whitespace-pre-line">{written.errors.join("\n")}</p>)}
        </ToolOutput>
      </>
    );
  };

/** A picked file's line, read for the pill: what it is, its name, and where it is. */
const pillOf = (line: string) => {
  const reference = /"([^"]+)"/.exec(line)?.[1] ?? line;
  return { reference, name: reference.split("/").pop() || reference, vocabulary: /^type\s*\{/.test(line.trim()) };
};

/**
 * The files a request was sent with, under its words: as the composer showed them before it was sent
 * — a vocabulary's book or a file's page, and its name — with where it is on hover, as Zed shows a
 * mention.
 */
const filesPart = (part: { data: unknown }) => (
  <span className="flex flex-wrap gap-1">
    {(part.data as Files).lines.map(pillOf).map(({ reference, name, vocabulary }) => {
      const Icon = vocabulary ? BookMarked : FileText;
      return (
        <Tooltip key={reference}>
          <TooltipTrigger asChild>
            <Source className="max-w-56">
              <Icon aria-hidden className="text-muted-foreground" />
              <span className="truncate">{name}</span>
            </Source>
          </TooltipTrigger>
          <TooltipContent>{reference}</TooltipContent>
        </Tooltip>
      );
    })}
  </span>
);

/**
 * **The Assistant**, in the editor's dock: ask for a program — from nothing, with the files picked
 * with +, or a change to the one in the editor — and what fossil checked clean arrives in the editor
 * as a diff to keep or undo, with a checkpoint in the conversation to go back to the program as it
 * was. Each try the agent makes is a step: the program it wrote and fossil's answer.
 *
 * The conversation is kept (`lib/assistant-conversation.ts`), so a draft reopened resumes it.
 *
 * `program` is the Assistant's own, open in fossil, each program it writes checked on it as the
 * editor's bar and Build check (`lib/fossil/check.ts`); `script` reads the editor's text when a request is
 * sent; `onChange` hands each change to the editor, and `onRestore` a checkpoint's program.
 */
export function AssistantChat({
  program,
  script,
  connections,
  formats,
  conversation,
  onChange,
  onRestore,
  onStarted,
  pending,
}: {
  program: FossilProgram;
  /** Where the conversation is kept: read once, saved after each reply. */
  conversation: KeptChatOptions<UIMessage>;
  script: () => string;
  connections: readonly StorageConnection[];
  formats: readonly Format[];
  onChange: (change: Change) => void;
  onRestore: (program: string) => void;
  /** Whether the conversation has a message yet: a new one has nothing to start again from. */
  onStarted?: (started: boolean) => void;
  /** What waits on the reader above the composer: the change to keep or undo, whole. */
  pending?: ReactNode;
}) {
  // Ask's two models, Ask's way: the browser's by default, the workspace's only when picked.
  const [picked, setPicked] = useState<PickedModel>("browser");
  const browser = useModel();
  const workspace = useWorkspaceModel();
  const model = picked === "workspace" && workspace ? workspace : browser;

  // The files picked for the next request, by id.
  const [files, setFiles] = useState<ReadonlyMap<string, SourceFile>>(new Map());
  const pick = useCallback(
    (some: readonly SourceFile[], on: boolean) =>
      setFiles((prev) => {
        const next = new Map(prev);
        for (const f of some) {
          if (on) next.set(f.id, f);
          else next.delete(f.id);
        }
        return next;
      }),
    [],
  );
  const drop = useCallback((ids: readonly string[]) => setFiles((prev) => new Map([...prev].filter(([id]) => !ids.includes(id)))), []);
  const list = useCallback((node: SourceBranch) => listChildren(node, formats), [formats]);
  const sources = useMemo(() => connections.filter((c) => c.direction !== "sink"), [connections]);

  // `useChat` keeps the first transport; the model and the files go with each request, in the AI
  // SDK's per-request `body` and the message's own parts.
  // keasy's one check, on the Assistant's own program, one at a time: each check sets its text.
  const check = useMemo<Check>(() => checkOn(program, engine), [program]);
  const asked = useTransportChat((onError) => assistantTransport({ model: browser, check, script, read: contextReader(check), onError }), conversation);
  const send = useCallback(
    (text: string, with_: readonly SourceFile[]) => {
      const parts: UIMessage["parts"] = [{ type: "text", text }];
      if (with_.length > 0) parts.push({ type: "data-files", data: { lines: with_.map(lineOf) } satisfies Files });
      setFiles(new Map());
      return asked.sendMessage({ parts }, { body: { model } });
    },
    [asked, model],
  );
  // A message edited in place (`Chat`'s pencil) is sent again under its id, with the files it carried;
  // a new one with the files picked now.
  const chat: typeof asked = {
    ...asked,
    sendMessage: (message, options) => {
      const text = message && "text" in message ? (message.text ?? "") : "";
      const edited = message?.messageId ? asked.messages.find((m) => m.id === message.messageId) : undefined;
      if (!edited) return send(text, [...files.values()]);
      const carried = edited.parts.filter((p) => p.type === "data-files");
      return asked.sendMessage({ parts: [{ type: "text", text }, ...carried], messageId: edited.id }, { ...options, body: { model } });
    },
  };

  // Each change once, as it arrives: the newest message's, when it carries one.
  const handed = useRef(new Set<string>());
  const last = chat.messages.at(-1);
  const change = last && chat.status === "ready" ? changeOf(last) : undefined;
  useEffect(() => {
    if (!last || !change || handed.current.has(last.id)) return;
    handed.current.add(last.id);
    onChange(change);
  }, [last, change, onChange]);

  const started = chat.messages.length > 0;
  useEffect(() => onStarted?.(started), [started, onStarted]);

  const vocabularies = useMemo(() => new Set([...files.values()].filter((f) => f.vocabulary).map((f) => f.id)), [files]);
  return (
    <Chat
      after={(message, messages) => {
        const made = changeOf(message);
        if (!made) return null;
        return (
          <Checkpoint asChild>
            <div>
              <CheckpointIcon />
              <span className="truncate">Before {quoted(requestOf(message, messages))}</span>
              <CheckpointTrigger onClick={() => onRestore(made.original)} />
            </div>
          </Checkpoint>
        );
      }}
      chat={chat}
      className="min-h-0 flex-1"
      context={
        <>
          <AddFiles connections={sources} list={list} onPick={pick} selected={new Set(files.keys())} />
          <SourceBar onDrop={drop} selected={new Set(files.keys())} vocabularies={vocabularies} />
          <ModelPicker
            browser={{ name: "Qwen3-4B", description: "Writes the program in this browser; fossil checks it." }}
            deeper="Writes longer programs, and gets more of them right."
            onValue={setPicked}
            sends={() => "your request, the program as written with every path, URL and value in it, the shape documents it imports, and the column names of its files; no row of data"}
            value={picked}
          />
          <ModelStatus loading={false} remote={picked === "workspace" ? "assistant" : undefined} />
        </>
      }
      data={{ files: filesPart }}
      empty={
        <Starts
          connections={sources}
          list={list}
          onStart={(some, prompt) => {
            void send(prompt, some);
          }}
        />
      }
      label={() => "Writing the program"}
      pending={pending}
      tools={{ write: writeStep(chat.messages) }}
      translations={{
        placeholder: "Describe the graph, or a change to the program…",
        worked: (calls) => {
          const n = calls.write ?? 0;
          return n > 1 ? `Checked by fossil, ${n} tries` : "Checked by fossil";
        },
      }}
    />
  );
}

/**
 * Before the first request: what the Assistant does, and the examples, one click each — the
 * example's files picked and its request sent, the shortest way from an empty workspace to a graph.
 */
function Starts({
  connections,
  list,
  onStart,
}: {
  connections: readonly StorageConnection[];
  list: (node: SourceBranch) => Promise<SourceNode[]>;
  onStart: (files: readonly SourceFile[], prompt: string) => void;
}): ReactNode {
  const [starting, setStarting] = useState<string | null>(null);
  const offered = EXAMPLES.flatMap((example) => {
    const connection = connections.find((c) => c.name === example.connection);
    return connection && example.prompt ? [{ example, connection, prompt: example.prompt }] : [];
  });
  return (
    <div className="m-auto flex max-w-xs flex-col items-center gap-4 text-balance text-center text-muted-foreground text-sm">
      <p>Pick files with +, and describe the graph. Or ask for a change to the program. fossil checks every program before it reaches the editor.</p>
      {offered.length > 0 && (
        <div className="flex flex-wrap justify-center gap-2">
          {offered.map(({ example, connection, prompt }) => (
            <Button
              disabled={starting !== null}
              key={example.connection}
              onClick={async () => {
                setStarting(example.connection);
                try {
                  const folders = await Promise.all([EXAMPLE_DATA, EXAMPLE_SHAPES].map((under) => list({ ...connectionNode(connection), under })));
                  onStart(folders.flat().filter((n): n is SourceFile => n.kind === "file"), prompt);
                } catch (err) {
                  toastError(err, `Could not open the ${example.title} example`);
                }
                setStarting(null);
              }}
              size="sm"
              variant="outline"
            >
              {starting === example.connection ? <Spinner /> : <span aria-hidden>{example.emoji}</span>}
              {example.title}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
