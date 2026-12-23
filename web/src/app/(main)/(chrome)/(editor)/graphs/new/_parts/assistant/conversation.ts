/**
 * The assistant's conversation as data: which turns are said, in order, from what the hook answers
 * (`AssistantData`) and what the person has replied. Nothing is drawn here: the transcript is derived
 * again on every change, so a pick changed above re-reads everything below it. The program it writes
 * is the editor's, beside it; the thread is what was said and decided, and ends on the plan — *Build
 * graph*, waiting on the person's approval. What is kept of it is its structure (`messagesOf`), and a
 * conversation kept is opened again from that (`restore`) — the counts, rows and sentences are the
 * profile's to say again (docs/design/assistant.md, *the conversation is kept*).
 */

import type {
  AssistantMessage,
  FileReference,
  StoredParts,
} from "@/lib/assistant-conversation";
import type { Program } from "@/lib/fossil/program";
import {
  type AssistantData,
  type BuildProgress,
  type DecisionItem,
  optionOf,
} from "./model";

/** What the person has replied, beyond the picks and choices the hook keeps. */
export interface Replies {
  /**
   * The first message — the picked files and *what is it about?* sent together: `undefined` until
   * sent, `""` when nothing was said about them.
   */
  about: string | undefined;
}

export const NO_REPLIES: Replies = { about: undefined };

/** The files a connection contributed to the first message, as its chip counts them. */
export interface SentSource {
  connection: string;
  files: number;
}

/** One turn of the transcript: the assistant's (`said`) or the person's reply. */
export type Turn =
  | { kind: "sent"; sources: SentSource[]; about: string }
  | { kind: "understood" }
  | { kind: "assumed"; item: DecisionItem }
  /** The program is written: *Build graph*, as a call waiting on the person's approval. Kept with the program. */
  | { kind: "plan" };

/** What the composer takes: the first message, or nothing while the files are read and after. */
export type Waiting = "send" | "reading" | null;

export interface Conversation {
  turns: Turn[];
  waiting: Waiting;
  /** The graph was built from it: it stays as it was built. */
  closed: boolean;
}

/** The files picked, counted by the connection they are read through (an id is `<connection>:<path>`). */
function sourcesOf(selected: ReadonlySet<string>): SentSource[] {
  const counts = new Map<string, number>();
  for (const id of selected) {
    const connection = id.slice(0, id.indexOf(":"));
    counts.set(connection, (counts.get(connection) ?? 0) + 1);
  }
  return [...counts].map(([connection, files]) => ({ connection, files }));
}

/**
 * What the graph built from these files is called: the connections they are read through, as the
 * person named them — *Nobel laureates*. The conversation's own name for its graph, until the person
 * renames it.
 */
export function graphName(files: readonly FileReference[]): string {
  const names = [...new Set(files.map((f) => f.connection))];
  return names.length > 0 ? names.join(", ") : "New graph";
}

/**
 * The transcript so far, and what the composer takes. Nothing blocks it, the build included: each
 * decision is said as the option assumed, which the person changes in place, and once the program is
 * written the plan asks to build it.
 */
export function converse(
  data: Pick<AssistantData, "selected" | "reading" | "decisions"> & {
    /** The program the mapping wrote, `null` until it has. */
    program: Program | null;
    /** The build's progress, when one has been asked for in this tab. */
    build?: BuildProgress | null;
  },
  replies: Replies,
): Conversation {
  const turns: Turn[] = [];
  const stop = (waiting: Waiting, closed = false): Conversation => ({
    turns,
    waiting,
    closed,
  });

  if (replies.about === undefined) return stop("send");
  turns.push({
    kind: "sent",
    sources: sourcesOf(data.selected),
    about: replies.about,
  });
  if (data.reading !== null) return stop("reading");

  turns.push({ kind: "understood" });
  // Each decision is said under what was understood, as the line of what was assumed.
  for (const item of data.decisions ?? [])
    turns.push({ kind: "assumed", item });
  if (data.program !== null) turns.push({ kind: "plan" });
  return stop(null, data.build?.state === "done");
}

/** The label of the option a decision stands at. */
export function takenLabel(item: DecisionItem): string | undefined {
  return item.decision.options.find((o) => o.id === optionOf(item))?.label;
}

// ── What is kept of it ──────────────────────────────────────────────────────

type Part = AssistantMessage["parts"][number];
const data = <K extends keyof StoredParts>(name: K, value: StoredParts[K]) =>
  ({ type: `data-${name}`, data: value }) as Part;

/** The person's turns; every other kind is the assistant's. */
const PERSON = new Set<Turn["kind"]>(["sent"]);

/** A decision as it stands at `item`: the option taken, and whether it was taken without asking. */
const decisionPart = (item: DecisionItem) =>
  data("decision", {
    decision: item.decision,
    option: optionOf(item),
    assumed: item.chosen === null,
  });

/** The id of a turn's message: its kind, and what it is about where a kind is said more than once. */
function messageId(turn: Turn): string {
  switch (turn.kind) {
    case "assumed":
      return `${turn.kind}:${turn.item.decision.id}`;
    default:
      return turn.kind;
  }
}

/** What a turn keeps beside its kind: what the person picked, chose or typed, and the program. */
function partsOf(
  turn: Turn,
  {
    files,
    program,
  }: { files: readonly FileReference[]; program: Program | null },
): Part[] {
  switch (turn.kind) {
    case "sent":
      // One message: the files and what they are about, together.
      return [
        data("files", {
          files: files.map(({ connection, path }) => ({ connection, path })),
        }),
        data("about", { text: turn.about }),
      ];
    case "assumed":
      return [decisionPart(turn.item)];
    case "plan":
      return program === null
        ? []
        : [
            data("program", {
              program: program.script,
              documents: { ...program.documents },
            }),
          ];
    default:
      return [];
  }
}

/**
 * The transcript as it is kept: a message per turn, each with its kind and what the person picked,
 * chose or typed — the files as locations, the decisions with the option taken, the program planned. Nothing the turns show of the data: no count, no row, no sentence.
 */
export function messagesOf(
  turns: readonly Turn[],
  kept: { files: readonly FileReference[]; program: Program | null },
): AssistantMessage[] {
  return turns.map((turn) => ({
    id: messageId(turn),
    role: PERSON.has(turn.kind) ? "user" : "assistant",
    parts: [data("turn", { kind: turn.kind }), ...partsOf(turn, kept)],
  }));
}

/** A kept conversation, as the chat starts from it again. */
export interface Restored {
  replies: Replies;
  files: FileReference[];
  /** The options the person chose, by decision: what the hook raises the decisions with again. */
  chosen: Record<string, string>;
  /** The program last written, the editor's until the mapping writes it again. */
  program: Program | null;
}

/**
 * Where a kept conversation stood: the files picked, what it is about, the person's choices (an
 * assumption stays the default's to make again), and the program. The last word on each wins, as the conversation said it.
 */
export function restore(messages: readonly AssistantMessage[]): Restored {
  const kinds = new Set<string>();
  let files: FileReference[] = [];
  let about: string | undefined;
  let program: Program | null = null;
  const chosen: Record<string, string> = {};
  for (const message of messages)
    for (const part of message.parts)
      switch (part.type) {
        case "data-turn":
          kinds.add(part.data.kind);
          break;
        case "data-files":
          files = part.data.files;
          break;
        case "data-about":
          about = part.data.text;
          break;
        case "data-decision": {
          const { decision, option, assumed } = part.data;
          if (option !== null && !assumed) chosen[decision.id] = option;
          else delete chosen[decision.id];
          break;
        }
        case "data-program":
          program = {
            script: part.data.program,
            documents: part.data.documents,
          };
          break;
      }
  const sent = files.length > 0 && kinds.has("sent");
  // The plan's approval is not restored: a conversation reopened is not mid-build.
  return {
    replies: { about: sent ? (about ?? "") : undefined },
    files,
    chosen,
    program,
  };
}
