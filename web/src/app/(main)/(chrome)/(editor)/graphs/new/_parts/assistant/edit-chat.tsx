"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { useChat } from "@ai-sdk/react";
import type { UIMessage } from "ai";
import type { FossilProgram } from "@fossil-lang/wasm";
import type { Edit } from "@fossil-lang/types";
import { Chat, Checkpoint, CheckpointIcon, CheckpointTrigger, ToolInput, ToolOutput, type ToolPart } from "@kanzo-tech/ai";
import { useModel, useWorkspaceModel } from "@/lib/ai";
import { DeeperNotice, ModelPicker, type PickedModel } from "@/components/model-picker";
import { ModelStatus } from "@/components/model-status";
import { type Change, type Checked, editTransport } from "./tasks/edit";

/** The change a message carries, when fossil made one. */
const changeOf = (message: UIMessage): Change | undefined =>
  message.parts.flatMap((p) => (p.type === "data-change" ? [(p as { data: Change }).data] : []))[0];

/** The request a message answers: the person's message before it. */
const requestOf = (message: UIMessage, messages: readonly UIMessage[]) => {
  const before = messages[messages.indexOf(message) - 1];
  return (before?.parts ?? []).flatMap((p) => (p.type === "text" ? [p.text] : [])).join(" ");
};

/** «los nombres de las monturas…»: a request, short enough for a checkpoint's line. */
const quoted = (request: string) => `“${request.length > 32 ? `${request.slice(0, 32).trimEnd()}…` : request}”`;

/** An edit as a line a person reads: what it does, to which field, from what. */
const said = (edit: Edit): string => {
  switch (edit.action) {
    case "read":
      return `${edit.field} reads ${edit.column}`;
    case "link":
      return `${edit.field} links by ${edit.column}`;
    case "drop":
      return `${edit.field} is no longer filled`;
    case "language":
      return `${edit.field} is tagged @${edit.language}`;
    case "keep":
      return `${edit.type} keeps the rows where ${edit.column} ${edit.op} ${edit.value}`;
    case "iri":
      return `${edit.type}'s IRIs are ${edit.template}`;
  }
};

/** A check's step, opened: the edits in words, and what fossil said of them. */
const editStep = (part: ToolPart) => {
  const edits = (part.input as { edits?: Edit[] } | undefined)?.edits ?? [];
  const checked = part.state === "output-available" ? (part.output as Checked) : undefined;
  return (
    <>
      <ToolInput label="Edits">
        <p className="whitespace-pre-line">{edits.map(said).join("\n")}</p>
      </ToolInput>
      <ToolOutput label="fossil">{checked && (checked.changed > 0 ? "Applied and checked" : "Already in the program")}</ToolOutput>
    </>
  );
};

/**
 * The Assistant's conversation once there is a program: ask for a change, and it arrives in the
 * editor as a diff to keep or undo, with a checkpoint in the conversation to go back to the program
 * as it was. `program` is the editor's, open in fossil; `script` reads the editor's text when a
 * request is sent; `onChange` hands each change fossil made to the editor, and `onRestore` a
 * checkpoint's program.
 */
export function EditChat({
  program,
  script,
  onChange,
  onRestore,
  empty,
}: {
  program: FossilProgram;
  script: () => string;
  onChange: (change: Change) => void;
  onRestore: (program: string) => void;
  /** What the panel holds before the first request: the conversation that wrote the program, when one did. */
  empty?: ReactNode;
}) {
  // Ask's two models, Ask's way: the browser's by default, the workspace's only when picked.
  const [picked, setPicked] = useState<PickedModel>("browser");
  const browser = useModel();
  const workspace = useWorkspaceModel();
  const model = picked === "workspace" && workspace ? workspace : browser;
  // `useChat` keeps the first transport; the model goes with each request, as the AI SDK's
  // per-request `body` carries what a request needs and the transport did not have.
  const [transport] = useState(() => editTransport({ model: browser, program, script }));
  const asked = useChat({ transport });
  const chat: typeof asked = { ...asked, sendMessage: (message, options) => asked.sendMessage(message, { ...options, body: { ...options?.body, model } }) };

  // Each change once, as it arrives: the newest message's, when it carries one.
  const handed = useRef(new Set<string>());
  const last = chat.messages.at(-1);
  const change = last && chat.status === "ready" ? changeOf(last) : undefined;
  useEffect(() => {
    if (!last || !change || handed.current.has(last.id)) return;
    handed.current.add(last.id);
    onChange(change);
  }, [last, change, onChange]);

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
          <ModelPicker
            browser={{ name: "Qwen3-4B", description: "Changes checked by fossil, in this browser." }}
            deeper="Reads more into a request."
            onValue={setPicked}
            sends={() => "your request, the program as written with every path, URL and value in it, and its type, field and column names; no row of data"}
            value={picked}
          />
          <ModelStatus loading={false} remote={picked === "workspace" ? "assistant" : undefined} />
        </>
      }
      notice={picked === "workspace" && !workspace ? <DeeperNotice use="the Assistant" /> : undefined}
      tools={{ edit: editStep }}
      empty={
        empty ?? <p className="m-auto max-w-xs text-balance text-center text-muted-foreground text-sm">
          Ask for a change to the program. fossil checks it before it reaches the editor.
        </p>
      }
      label={(part: ToolPart) => (part.input as { meaning?: string } | undefined)?.meaning ?? "Changing the program"}
      translations={{
        placeholder: "Ask for a change to the program…",
        worked: (calls) => {
          const n = calls.edit ?? 0;
          // Said of every answer, accepted or not: `worked` hears the calls, not how they ended.
          return n > 1 ? `Checked by fossil, ${n} tries` : "Checked by fossil";
        },
      }}
    />
  );
}
