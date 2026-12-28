"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { useChat } from "@ai-sdk/react";
import type { UIMessage } from "ai";
import type { FossilProgram } from "@fossil-lang/wasm";
import { Chat, Checkpoint, CheckpointIcon, CheckpointTrigger, type ToolPart } from "@kanzo-tech/ai";
import { useModel } from "@/lib/ai";
import { type Change, editTransport } from "./tasks/edit";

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
  const model = useModel();
  // `useChat` keeps the first transport; the program and the model are the screen's for its life.
  const [transport] = useState(() => editTransport({ model, program, script }));
  const chat = useChat({ transport });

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
