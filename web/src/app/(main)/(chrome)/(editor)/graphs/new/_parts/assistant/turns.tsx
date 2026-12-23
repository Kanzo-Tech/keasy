"use client";

import { Lightbulb } from "lucide-react";
import { useId, useState } from "react";
import { Message, MessageContent, Tool, ToolHeader, type ToolPart, Working } from "@kanzo-tech/ai";
import {
  Badge,
  Button,
  Question,
  QuestionChoice,
  QuestionChoices,
  QuestionPrompt,
  ShellFooter,
} from "@kanzo-tech/ui";
import { ProblemView } from "@/components/problem-view";
import { type SentSource, takenLabel } from "./conversation";
import { type BuildProgress, type DecisionItem, optionOf, type TaskFailure, type Thing } from "./model";
import { listed } from "./tasks/model";

/** The assistant's turn: its words first, then what it carries. */
export function Said({ children }: { children: React.ReactNode }) {
  return (
    <Message role="assistant">
      <MessageContent className="gap-3">{children}</MessageContent>
    </Message>
  );
}

// ── What the person sent, and the work under way ────────────────────────────

/** A connection's chip on the first message: *@Nobel laureates · 6 files*. */
const chipOf = ({ connection, files }: SentSource) => `@${connection} · ${files === 1 ? "1 file" : `${files} files`}`;

/**
 * The first message: the files sent as a chip a connection above what the person said they are about
 * (nothing, when they said nothing). Both travel together, from the composer.
 */
export function SentTurn({ sources, about }: { sources: readonly SentSource[]; about: string }) {
  return (
    <Message data-reply="" role="user">
      <MessageContent className="gap-1.5">
        <span className="flex flex-wrap gap-1.5">
          {sources.map((source) => (
            <Badge key={source.connection} variant="secondary">
              {chipOf(source)}
            </Badge>
          ))}
        </span>
        {about && <span>{about}</span>}
      </MessageContent>
    </Message>
  );
}

/** What the assistant is doing now, at the thread's end: one line, gone when the work is done. */
export function WorkingLine({ children }: { children: string }) {
  return (
    <li data-working="">
      <Working className="text-muted-foreground text-sm">{children}</Working>
    </li>
  );
}

// ── What is in it ───────────────────────────────────────────────────────────

/**
 * What was understood, in one short line — the kinds of thing, and that the program beside it is
 * written from them — the files the graph leaves out, and under it what was assumed (`children`).
 */
export function UnderstoodTurn({
  things,
  leftOut = [],
  problems = [],
  children,
}: {
  things: readonly Thing[];
  /** The files the program leaves out: said, never dropped in silence. */
  leftOut?: readonly string[];
  problems?: readonly { id: string; problem: unknown }[];
  children?: React.ReactNode;
}) {
  return (
    <Said>
      {things.length === 0 ? (
        <p>I could not find anything to read in these files.</p>
      ) : (
        <p>I found {listed(things.map((t) => t.name))}, and wrote the program for them beside this.</p>
      )}
      {leftOut.length > 0 && (
        <p className="text-muted-foreground text-sm" data-left-out="">
          I left out {listed(leftOut)}: nothing tells one of {leftOut.length === 1 ? "its" : "their"} rows from another, and
          nothing links to {leftOut.length === 1 ? "it" : "them"}.
        </p>
      )}
      {problems.map(({ id, problem }) => (
        <ProblemView error={problem} key={id} />
      ))}
      {children}
    </Said>
  );
}

// ── Decisions ───────────────────────────────────────────────────────────────

/**
 * A decision as `@kanzo-tech/ui`'s `Question`: its question, and its options to pick one of — never a
 * free answer. An option's `detail` is not drawn: the label is the option.
 */
export function DecisionChoice({ item, onChoose }: { item: DecisionItem; onChoose: (option: string) => void }) {
  const { decision } = item;
  return (
    <Question
      name={decision.id}
      // One option, never several: the answer is a string.
      onValueChange={(d) => typeof d.value === "string" && d.value && onChoose(d.value)}
      value={optionOf(item)}
    >
      <QuestionPrompt>{decision.question}</QuestionPrompt>
      <QuestionChoices>
        {decision.options.map((option) => (
          <QuestionChoice key={option.id} value={option.id}>
            {option.label}
          </QuestionChoice>
        ))}
      </QuestionChoices>
    </Question>
  );
}

/**
 * A decision, said as what was taken, in what was understood — *I assumed: A value of its own ·
 * Change* — with why, in grey under it, from the evidence fossil weighed, and its options behind
 * **Change**, the one door to them: picking another is how it changes.
 */
export function Assumption({ item, onChoose }: { item: DecisionItem; onChoose: (option: string) => void }) {
  const [open, setOpen] = useState(false);
  const options = useId();
  return (
    <div aria-label={item.decision.question} className="flex flex-col gap-3" data-decision={item.decision.id} role="group">
      {/* The icon beside the sentence, not above it: in a narrow dock the sentence wraps under itself. */}
      <p className="flex items-start gap-1.5 text-muted-foreground text-sm" data-assumption={item.decision.id}>
        <Lightbulb aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span>
          I assumed for {item.about}: <span className="font-semibold text-foreground">{takenLabel(item)}</span>{" "}
          <Button aria-controls={options} aria-expanded={open} className="h-auto p-0 text-sm" onClick={() => setOpen(!open)} variant="link">
            Change
          </Button>
          <span className="block text-xs" data-why="">
            {item.why}
          </span>
        </span>
      </p>
      <div hidden={!open} id={options}>
        {open && <DecisionChoice item={item} onChoose={onChoose} />}
      </div>
    </div>
  );
}

// ── The plan ────────────────────────────────────────────────────────────────

/** What the plan's call says of itself, in the AI SDK's states: its approval asked, then the build's. */
const PLAN_WORDS = { "approval-requested": "Awaiting approval", "approval-responded": "Building", "output-available": "Built", "output-denied": "Not now" };

/** The plan as the AI SDK's tool part `Tool` draws: one call, `Build graph`, and where it stands. */
function planPart(build: BuildProgress | null, declined: boolean): ToolPart {
  const call = { type: "dynamic-tool", toolName: "Build graph", toolCallId: "build-graph", input: {} } as const;
  if (build === null) {
    return declined
      ? { ...call, state: "output-denied", approval: { id: call.toolCallId, approved: false } }
      : { ...call, state: "approval-requested", approval: { id: call.toolCallId } };
  }
  switch (build.state) {
    case "building":
      return { ...call, state: "approval-responded", approval: { id: call.toolCallId, approved: true } };
    case "done":
      return { ...call, state: "output-available", output: { graph: build.graphId } };
    case "failed":
      return { ...call, state: "output-error", errorText: "The graph could not be built" };
  }
}

/**
 * The plan, once the program is written: *Build graph* as a call waiting on the person's approval,
 * as Claude asks before it acts — what the graph will hold, what it reads and where it lands, with
 * **Build** and **Not now**. **Build** is the header's *Build graph*; **Not now** leaves it there.
 * Building, it says so, and the page goes on to the graph's summary; failed, why, with a retry.
 */
export function PlanTurn({
  build,
  declined,
  things,
  sources,
  destination,
  blocked,
  onBuild,
  onDecline,
}: {
  build: BuildProgress | null;
  /** The person said **Not now**. */
  declined: boolean;
  things: readonly Thing[];
  sources: readonly SentSource[];
  /** Where the graph lands, `@sink/folder/`, or `null` while it is not chosen. */
  destination: string | null;
  /** Why it cannot be built yet, as the header's *Build graph* says it, or `null`. */
  blocked: string | null;
  onBuild: () => void;
  onDecline: () => void;
}) {
  const part = planPart(build, declined);
  return (
    <Tool aria-label="Build graph" data-plan={part.state} part={part} translations={PLAN_WORDS}>
      <ToolHeader>Build graph</ToolHeader>
      {/* Not behind the header's toggle: an approval asked for is read and answered in place. */}
      <ShellFooter className="gap-3 p-3">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-muted-foreground">Types</dt>
          <dd>{things.length > 0 ? listed(things.map((t) => t.name)) : "None found yet"}</dd>
          <dt className="text-muted-foreground">From</dt>
          <dd className="flex flex-wrap gap-1.5">
            {sources.map((source) => (
              // Wraps rather than run past the dock's edge.
              <Badge className="h-auto whitespace-normal" key={source.connection} variant="secondary">
                {chipOf(source)}
              </Badge>
            ))}
          </dd>
          <dt className="text-muted-foreground">To</dt>
          <dd className="font-mono text-xs">{destination ?? "Pick where it lands, in the status bar"}</dd>
        </dl>
        {build?.state === "failed" && <ProblemView error={build.problem} onRetry={onBuild} />}
        {build === null && !declined && (
          // The header's Build graph and this one are one action: held up, both are off, and the
          // header's tooltip and the fields marked in red say why — not a sentence here too.
          <div className="flex gap-2">
            <Button disabled={!!blocked} onClick={onBuild} size="sm" title={blocked ?? undefined}>
              Build
            </Button>
            <Button onClick={onDecline} size="sm" variant="outline">
              Not now
            </Button>
          </div>
        )}
      </ShellFooter>
    </Tool>
  );
}

const FAILED: Record<TaskFailure["task"], string> = {
  mapping: "I could not write how these files become your graph.",
};

/** A step that failed, said where the conversation stopped, with the way to try again. */
export function TaskFailed({ failure }: { failure: TaskFailure }) {
  return (
    <Said>
      <p data-task={failure.task}>{FAILED[failure.task]}</p>
      <ProblemView error={failure.problem} onRetry={failure.retry} />
    </Said>
  );
}
