"use client";

import { type ReactNode, useState } from "react";
import { Link } from "@kanzo-tech/navigation/next";
import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
  MessageList,
  PromptInput,
  PromptInputSubmit,
  PromptInputTextarea,
  PromptInputToolbar,
} from "@kanzo-tech/ai";
import { Button, Spinner } from "@kanzo-tech/ui";
import { Sparkles } from "lucide-react";
import { EXAMPLE_DATA, EXAMPLES } from "@/lib/examples";
import { toastError } from "@/lib/errors";
import { connectionNode, type SourceFile } from "../sources";
import { graphName } from "./conversation";
import type { BuildProgress } from "./model";
import type { AssistantSession } from "./session";
import { AddFiles, SourceBar, type SourceBarProps } from "./source-bar";
import {
  Assumption,
  PlanTurn,
  SentTurn,
  TaskFailed,
  UnderstoodTurn,
  WorkingLine,
} from "./turns";
import { workingOf } from "./working";

const ABOUT_PLACEHOLDER = "What is this data about?";

/**
 * **New graph**, before anything is written: the Assistant's composer in the middle of the page, as
 * Claude opens — the files from a connection and what they are about — the examples one click each,
 * and the two other ways in: *write the program yourself*, which opens the same editor with the
 * Assistant waiting beside it, and *import RDF files as they are*, which needs no program.
 */
export function AssistantStart({
  session,
  onWrite,
}: {
  session: AssistantSession;
  onWrite: () => void;
}) {
  const { assistant, send } = session;
  return (
    <div
      className="flex min-h-0 flex-1 flex-col justify-center gap-6 overflow-auto px-4 py-8"
      data-start=""
    >
      <h2 className="text-center font-semibold text-2xl tracking-tight">
        What would you like to explore?
      </h2>
      <Composer {...assistant} onSend={send} />
      <div className="mx-auto flex w-full max-w-3xl flex-col items-center gap-4">
        <ExampleStarts
          connections={assistant.connections}
          list={assistant.list}
          onStart={(files, about) => {
            assistant.pick(files, true);
            send(about);
          }}
        />
        <p className="text-muted-foreground text-sm">
          Or{" "}
          <Button className="h-auto p-0" onClick={onWrite} variant="link">
            write the program yourself
          </Button>
          , or{" "}
          <Button asChild className="h-auto p-0" variant="link">
            <Link href="/graphs/new/import">import RDF files as they are</Link>
          </Button>
          .
        </p>
      </div>
    </div>
  );
}

/**
 * The Assistant in the editor's dock (docs/design/assistant.md, *A conversation beside its graph*):
 * before the first message, what it does and its composer; after it, the thread — what was sent,
 * what was found and assumed, and the plan, *Build graph*, waiting on the person's approval — while
 * the program it writes is the editor's, beside it. `status` is how the model stands, when it says
 * anything.
 */
export function AssistantThread({
  session,
  build,
  declined,
  destination,
  closed,
  onBuild,
  onDecline,
}: {
  session: AssistantSession;
  build: BuildProgress | null;
  declined: boolean;
  destination: string | null;
  /** A graph was built from this conversation: read as it was built, and never saved. */
  closed: boolean;
  onBuild: () => void;
  onDecline: () => void;
}) {
  const { assistant, conversation, replies, send, choose } = session;
  const { turns, waiting } = conversation;
  if (waiting === "send" && assistant.failures.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div
          className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center"
          data-empty=""
        >
          <p className="flex items-center gap-1.5 font-medium">
            <Sparkles aria-hidden className="size-4" />
            Assistant
          </p>
          <p className="text-muted-foreground text-sm">
            Add files and I write the program for them.
          </p>
        </div>
        <Composer {...assistant} onSend={send} />
      </div>
    );
  }
  const sources = turns.flatMap((t) => (t.kind === "sent" ? t.sources : []));
  const working = workingOf({
    files: assistant.selected.size,
    reading: assistant.reading,
    things: assistant.understanding.things,
    decisions: assistant.decisions,
    failures: assistant.failures,
    program: assistant.mapped,
    writing: assistant.writing,
    build,
  });
  const draw = (turn: (typeof turns)[number], index: number): ReactNode => {
    const key = `${turn.kind}-${index}`;
    switch (turn.kind) {
      case "sent":
        return <SentTurn about={turn.about} key={key} sources={turn.sources} />;
      case "understood":
        // What was assumed is said in the same message, under what was found.
        return (
          <UnderstoodTurn
            key={key}
            problems={assistant.problems}
            things={assistant.understanding.things}
          >
            {turns.flatMap((t) =>
              t.kind === "assumed"
                ? [
                    <Assumption
                      item={t.item}
                      key={t.item.decision.id}
                      onChoose={(option) => choose(t.item.decision.id, option)}
                    />,
                  ]
                : [],
            )}
          </UnderstoodTurn>
        );
      case "assumed":
        return null;
      case "plan":
        return closed ? null : (
          <PlanTurn
            build={build}
            declined={declined}
            destination={destination}
            key={key}
            onBuild={onBuild}
            onDecline={onDecline}
            sources={sources}
            things={assistant.understanding.things}
          />
        );
    }
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* A turn added takes the pin back, as Conversation's own does; reading back up releases it. */}
      <Conversation>
        <ConversationContent className="px-4 py-5">
          <MessageList className="gap-5">
            {turns.map((turn, index) => draw(turn, index))}
            {assistant.failures.map((f) => (
              <TaskFailed failure={f} key={f.task} />
            ))}
            {working && <WorkingLine>{working}</WorkingLine>}
          </MessageList>
        </ConversationContent>
        <ConversationScrollButton className="inset-x-auto end-4" />
      </Conversation>
      {closed && replies.about !== undefined && (
        <ClosedBar name={graphName(assistant.files)} />
      )}
    </div>
  );
}

/**
 * The conversation, once a graph is built from it: a bar saying so, and the way on — a new graph,
 * which the page opens clean for the `new` it is given.
 */
function ClosedBar({ name }: { name: string }) {
  // The page keys its conversation on this, so the same route opens a conversation of its own.
  const [fresh] = useState(() => crypto.randomUUID());
  return (
    <div className="shrink-0 px-4 pb-4">
      <div
        className="flex flex-col gap-2 rounded-xl border border-dashed bg-muted/40 px-4 py-3 text-muted-foreground text-sm"
        data-closed=""
      >
        <span>
          This conversation built <b className="text-foreground">{name}</b>, and
          stays as it was built.
        </span>
        <Button asChild className="self-start" size="sm" variant="outline">
          <Link href={`/graphs/new?new=${fresh}`}>Start a new graph</Link>
        </Button>
      </div>
    </div>
  );
}

/**
 * The first message: **Add from a connection**, a + at the bottom left as Claude's, a page of ⌘K; what
 * is picked as cards above the field; and the field says what they are about. Sent once a source is picked.
 */
function Composer({
  connections,
  list,
  selected,
  vocabularies,
  pick,
  drop,
  onSend,
}: Pick<
  SourceBarProps,
  "connections" | "list" | "selected" | "vocabularies"
> & {
  pick: SourceBarProps["onPick"];
  drop: SourceBarProps["onDrop"];
  onSend: (about: string) => void;
}) {
  const [draft, setDraft] = useState("");
  const canSend = selected.size > 0;
  return (
    <div className="mx-auto w-full max-w-3xl shrink-0 px-4 pb-4">
      <PromptInput
        className="bg-card"
        onSubmit={(e) => {
          e.preventDefault();
          if (canSend) onSend(draft.trim());
        }}
      >
        <SourceBar
          onDrop={drop}
          selected={selected}
          vocabularies={vocabularies}
        />
        <PromptInputTextarea
          aria-label="What is this data about?"
          className="min-h-14"
          onChange={(e) => setDraft(e.target.value)}
          placeholder={ABOUT_PLACEHOLDER}
          value={draft}
        />
        <PromptInputToolbar className="justify-between">
          <AddFiles
            connections={connections}
            list={list}
            onPick={pick}
            selected={selected}
          />
          <PromptInputSubmit className="ms-0" disabled={!canSend} />
        </PromptInputToolbar>
      </PromptInput>
    </div>
  );
}

/**
 * The examples' first message, one click each: the example's files picked and what they are about
 * said, as if typed — the shortest way from an empty workspace to a graph to explore.
 */
function ExampleStarts({
  connections,
  list,
  onStart,
}: Pick<SourceBarProps, "connections" | "list"> & {
  onStart: (files: readonly SourceFile[], about: string) => void;
}) {
  const [starting, setStarting] = useState<string | null>(null);
  const offered = EXAMPLES.flatMap((example) => {
    const connection = connections.find((c) => c.name === example.connection);
    return connection && example.prompt
      ? [{ example, connection, prompt: example.prompt }]
      : [];
  });
  if (offered.length === 0) return null;
  return (
    <div className="flex flex-wrap justify-center gap-2">
      {offered.map(({ example, connection, prompt }) => (
        <Button
          disabled={starting !== null}
          key={example.connection}
          onClick={async () => {
            setStarting(example.connection);
            try {
              const nodes = await list({
                ...connectionNode(connection),
                under: EXAMPLE_DATA,
              });
              onStart(
                nodes.filter((n): n is SourceFile => n.kind === "file"),
                prompt,
              );
            } catch (err) {
              toastError(err, `Could not open the ${example.title} example`);
              setStarting(null);
            }
          }}
          size="sm"
          variant="outline"
        >
          {starting === example.connection ? (
            <Spinner />
          ) : (
            <span aria-hidden>{example.emoji}</span>
          )}
          {example.title}
        </Button>
      ))}
    </div>
  );
}
