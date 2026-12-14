"use client";

import { useEffect, useRef } from "react";
import type { UIMessage } from "ai";
import { MessageCircleQuestion, Sparkles } from "lucide-react";
import { askEdit, type AskTurn } from "@kanzo-tech/ai/data";
import { Spinner } from "@kanzo-tech/ui";
import { askParts } from "@/components/ask-parts";
import { Boundary } from "@/components/boundary";
import { ProblemView } from "@/components/problem-view";
import { useModelLoad } from "@/lib/ai";
import { useGraphAsk } from "@/lib/fossil/ask";
import { type AttachedGraph, GraphScope } from "@/lib/fossil/graph";
import type { PreviewState } from "@/lib/fossil/preview";
import type { Question } from "./model";

/** How many rows of each file the preview reads: `run`'s `limit` for `into: "memory"`. */
export const ROWS = 200;

export type Preview = PreviewState & { rerun: () => void };

/**
 * The panel's *Preview* (docs/design/assistant.md, *the preview is in the panel*): each question the
 * person kept, answered over the first rows with Ask's cards. It runs as soon as there is a program,
 * over the defaults. A decision changed runs it again: the answers it replaces stay on screen, dimmed
 * under *Updating…*, until the new ones land — and stay dimmed if the run fails.
 */
export function PreviewTab({ preview, questions, onAnswered }: { preview: Preview; questions: readonly Question[]; onAnswered: Answered }) {
  const graph = preview.state === "idle" ? null : preview.graph;
  const stale = graph !== null && preview.state !== "ready";
  return (
    <section aria-label="Preview" className="flex flex-col gap-3">
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 font-medium">
        <span className="flex items-center gap-2">
          <Sparkles aria-hidden className="size-4 text-primary" />
          Your data over its first {ROWS} rows
        </span>
        {preview.state === "running" && graph && (
          <span className="flex items-center gap-1.5 font-normal text-muted-foreground text-sm" role="status">
            <Spinner aria-hidden />
            Updating…
          </span>
        )}
      </p>
      {preview.state === "failed" && <ProblemView error={preview.problem} onRetry={preview.rerun} />}
      {!graph && preview.state !== "failed" && <Working>Writing the program and running it over the first rows…</Working>}
      {graph && (
        // The answers being replaced: still there to read, but plainly not the ones to act on.
        <div
          aria-busy={preview.state === "running" || undefined}
          className={stale ? "opacity-50 transition-opacity" : "transition-opacity"}
          data-stale={stale || undefined}
          inert={stale || undefined}
        >
          <Answers graph={graph} onAnswered={onAnswered} questions={questions} />
        </div>
      )}
      {graph && questions.length > 0 && (
        <p className="text-muted-foreground text-sm">
          These are the first {ROWS} rows of each file. The whole graph counts every row.
        </p>
      )}
    </section>
  );
}

function Working({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-center gap-2 text-muted-foreground" role="status">
      <Spinner aria-hidden />
      {children}
    </p>
  );
}

/** The questions answered over `graph`, each one Ask's turn: a new graph is a new chat, asked again. */
function Answers({ graph, questions, onAnswered }: { graph: AttachedGraph; questions: readonly Question[]; onAnswered: Answered }) {
  if (questions.length === 0) {
    return <p className="text-muted-foreground">Ask a question in the conversation, and it is answered here.</p>;
  }
  return (
    <Boundary fallback={<Working>Reading the preview…</Working>}>
      <GraphScope graph={graph} key={graph.name}>
        <Asked onAnswered={onAnswered} questions={questions} />
      </GraphScope>
    </Boundary>
  );
}

/**
 * Ask over the preview, as Discover's panel runs it (`useGraphAsk`): each kept question sent in turn —
 * one at a time, as a chat answers; a chip's spec at once, a typed question once the model is ready —
 * and each part drawn as `Chat` draws it
 * (`askParts`): an answer as an `AnswerCard` with its `AskChips`, which ask an edited spec again with
 * no model, and a decision as a question.
 */
function Asked({ questions, onAnswered }: { questions: readonly Question[]; onAnswered: Answered }) {
  const { chat, over } = useGraphAsk();
  const ready = useModelLoad().state === "ready";
  const { messages, status, sendMessage, regenerate } = chat;
  const sent = messages.filter((m) => m.role === "user").length;
  // A question whose request was stopped before it was answered: `useChat` stops its chat when its
  // effects are cleaned up, which Strict Mode does to a mount's effects, and the first question is
  // sent on this one's mount. It is still the chat's last message, and is asked again before the next.
  const unanswered = status === "ready" && messages.at(-1)?.role === "user";
  useEffect(() => {
    if (unanswered) void regenerate();
  }, [unanswered, regenerate]);
  // The next question, once the last one is answered: a chat answers one at a time. One taken from a
  // chip is asked as its spec, which needs no model; one the person typed waits for it.
  const waiting = (status === "error" || (status === "ready" && !unanswered)) && sent < questions.length ? questions[sent] : null;
  const next = waiting && (waiting.spec || ready) ? waiting : null;
  // Sending is no effect to run twice: React mounts a component twice in development (Strict Mode),
  // and a second send of the same question would be answered as the one after it. The question last
  // sent, by its id, is sent once.
  const asked = useRef<string | null>(null);
  useEffect(() => {
    if (next === null || asked.current === next.id) return;
    asked.current = next.id;
    // The chip's own words, beside the spec Ask reads (`askEdit`).
    void sendMessage(next.spec ? { parts: [{ type: "text", text: next.text }, ...askEdit(next.spec).parts.slice(1)] } : { text: next.text });
  }, [next, sendMessage]);

  const streaming = status === "streaming" || status === "submitted";
  // Each reply done is its question's answer: whether it answers, and the spec Ask read it as.
  useEffect(() => {
    if (streaming) return;
    const asked = messages.filter((m) => m.role === "user");
    asked.forEach((m, i) => {
      const reply = messages[messages.indexOf(m) + 1];
      const question = questions[i];
      if (reply?.role === "assistant" && question) onAnswered(question.id, outcomeOf(reply));
    });
  }, [messages, streaming, questions, onAnswered]);
  const parts = askParts({ over, send: (message) => void sendMessage(message) });
  // A question and its answer are one cell: each answer under the question that asked it.
  return (
    <div className="flex flex-col gap-3" data-preview-answers="">
      {waiting && !next && <Working>Preparing the model to answer your questions…</Working>}
      <div className="grid gap-3">
        {messages.map((message, index) =>
          message.role === "user" ? (
            <section className="flex flex-col gap-2 rounded-box border bg-card p-3.5" key={message.id}>
              <p className="flex items-center gap-2 font-medium">
                <MessageCircleQuestion aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                {message.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join(" ")}
              </p>
              {messages[index + 1]?.role === "assistant" && (
                <Answer
                  graphParts={parts}
                  message={messages[index + 1]!}
                  stopped={!(streaming && index + 1 === messages.length - 1)}
                />
              )}
            </section>
          ) : null,
        )}
      </div>
      {status === "submitted" && <Working>Answering…</Working>}
      {chat.error !== undefined && <ProblemView error={chat.error} uncoded="llm/failed" />}
    </div>
  );
}

/** What answering a question needs of its host: its id, and what the answer came to. */
export type Answered = (id: string, outcome: Pick<Question, "answerable" | "spec">) => void;

/**
 * What a reply of Ask's came to: answerable when it holds an answer, or asks the person a decision
 * (the question is answerable once it is taken); the spec is the one Ask read it as.
 */
function outcomeOf(reply: UIMessage): Pick<Question, "answerable" | "spec"> {
  const asks = reply.parts.flatMap((p) => (p.type === "data-ask" ? [(p as { data: AskTurn }).data] : []));
  const answered = reply.parts.some((p) => p.type === "data-answer") || asks.some((a) => a.decision !== undefined);
  return { answerable: answered, spec: answered ? asks.at(-1)?.spec : undefined };
}

/** What was answered to a question: its prose, and each data part drawn as `Chat` draws it (`askParts`). */
function Answer({
  message,
  graphParts,
  stopped,
}: {
  message: UIMessage;
  graphParts: ReturnType<typeof askParts>;
  /** Its read will never land: the chat is not streaming this message. */
  stopped: boolean;
}) {
  return (
    <div className="flex flex-col gap-2">
      {message.parts.map((part, i) => {
        const key = `${message.id}-${i}`;
        if (part.type === "text")
          return (
            <p className="whitespace-pre-wrap" key={key}>
              {part.text}
            </p>
          );
        if (!part.type.startsWith("data-")) return null;
        const draw = graphParts[part.type.slice("data-".length)];
        return <div key={key}>{draw?.(part as Parameters<NonNullable<typeof draw>>[0], { stopped })}</div>;
      })}
    </div>
  );
}
