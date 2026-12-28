/**
 * **A change to the program** — the Assistant beside the editor, Zed's way: the person asks for a
 * change, the model answers with a `ProgramEdit` held to the JSON Schema fossil gives for this
 * program (`editSchema`, every name one the program has), fossil applies it and checks the program
 * it gives (`edit`), and what fossil says goes back to the model for another attempt. Nothing here
 * edits the program or checks it: both are fossil's. The loop is kanzo-ui's Task, Ask's, with fossil
 * as its oracle.
 *
 * A request that is no change — a question about the data, something too vague — is answered in
 * words, by the schema's second branch, as an agent answers without a tool call.
 *
 * Each check is a call of the `edit` tool in the transcript: what the model proposed, and what
 * fossil said of it. So a first attempt fossil refuses and a second it accepts read as two steps,
 * with the reason between them.
 */

import type { Edit, EditOutcome, ProgramEdit, TextEdit } from "@fossil-lang/types";
import type { FossilProgram } from "@fossil-lang/wasm";
import type { Finding } from "@kanzo-tech/ui";
import { defineTask, runTask } from "@kanzo-tech/ai/task";
import { createUIMessageStream, jsonSchema, type ChatTransport, type JSONSchema7, type LanguageModel, type UIMessage, type UIMessageChunk } from "ai";

/** The other branch: a request that is no change, answered in words. */
export interface Reply {
  reply: string;
}

/** What the model answers. */
export type EditAnswer = ProgramEdit | Reply;

export const isReply = (answer: EditAnswer): answer is Reply => "reply" in answer;

/** One run: the request, and the program it is about, open in fossil with the editor's text. */
export interface EditInput {
  request: string;
  program: FossilProgram;
  script: string;
  /** Each check, as fossil made it: the transcript's `edit` call. */
  onCheck?: (answer: ProgramEdit, outcome: EditOutcome, before: readonly Diagnostic[]) => void;
}

const REPLY: JSONSchema7 = {
  type: "object",
  description: "Words, when the request is not a change to the program.",
  properties: { reply: { type: "string" } },
  required: ["reply"],
  additionalProperties: false,
};

/** A row of fossil's check, as `edit` gives it. */
type Diagnostic = Extract<EditOutcome, { outcome: "edited" }>["diagnostics"][number];

const errors = (diagnostics: readonly Diagnostic[]) => diagnostics.filter((d) => d.severity === 1);

/** The program's errors before a change: fossil's check of it with no edit, the rows `edit` gives. */
export function errorsBefore(program: FossilProgram): Diagnostic[] {
  const outcome = program.edit([]);
  return outcome.outcome === "edited" ? errors(outcome.diagnostics) : [];
}

/**
 * The errors a change brings that the program did not have. A program half written is the
 * ordinary one, and its errors are not the change's: refusing every change that leaves one sent
 * Qwen3 4B, on its next try, to fix fields nobody asked about. Compared by what they say, not
 * where, since a change moves the lines after it.
 */
export function introduced(outcome: EditOutcome, before: readonly Diagnostic[]): Diagnostic[] {
  if (outcome.outcome !== "edited") return [];
  const left = new Map<string, number>();
  const key = (d: Diagnostic) => `${d.code}\u0000${d.message}`;
  for (const d of before) left.set(key(d), (left.get(key(d)) ?? 0) + 1);
  return errors(outcome.diagnostics).filter((d) => {
    const n = left.get(key(d)) ?? 0;
    if (n > 0) left.set(key(d), n - 1);
    return n === 0;
  });
}

/**
 * A required field the change stops writing: only `drop` stops writing one, and the person asked
 * for it ("stop filling the people's email"), so it is said beside the diff the person reviews,
 * not refused.
 */
const UNWRITTEN = "shape/missing-required-property";

/**
 * Every edit is what the program already says (`edit/unchanged`). That is an answer, said as one,
 * not a mistake to send back — sent back, Qwen3 4B spent three tries and 17 s on a request that
 * needed none. What it answers is only that those edits are in the program, not that the request
 * is met: Qwen3 4B, asked to fill `Order.total`, proposed the `Order.buyer` link already there. So
 * the reply says the edits it checked ({@link WORDS}.unchanged), and the person sees at once what
 * the model understood.
 */
export const unchanged = (outcome: EditOutcome) =>
  outcome.outcome === "refused" && outcome.refused.every((r) => r.code === "edit/unchanged");

/** An edit as a line a person reads: what it does, to which field, from what. */
export const said = (edit: Edit): string => {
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

/** What fossil says of an outcome that does not hold, as the Task's findings: a refusal, or an error the change brings. */
export function findingsOf(outcome: EditOutcome, before: readonly Diagnostic[]): Finding<string>[] {
  if (unchanged(outcome)) return [];
  if (outcome.outcome === "refused") {
    return outcome.refused.map((r) => ({ severity: "violation" as const, rule: { id: r.code, label: r.code }, message: r.message, place: `/edits/${r.edit}` }));
  }
  return introduced(outcome, before)
    .filter((d) => d.code !== UNWRITTEN)
    .map((d) => ({ severity: "violation" as const, rule: { id: d.code, label: d.title }, message: `Line ${d.range.start.line + 1}: ${d.message}`, place: "/edits" }));
}

/** What a change leaves that the person should read beside it: each required field it stops writing. */
export function noticesOf(outcome: EditOutcome, before: readonly Diagnostic[]): string[] {
  return introduced(outcome, before)
    .filter((d) => d.code === UNWRITTEN)
    .map((d) => d.message);
}

/** One branch of the schema's `edits` items: an action, and the names it may take. */
interface Branch {
  properties: { action: { enum: [string] }; field?: { enum: string[] }; column?: { enum: string[] }; type?: { enum: string[] } };
}

/**
 * What the schema holds, as the prompt says it: each type's fields, which are filled, and the
 * columns its rows have. WebLLM holds the answer to the schema by grammar and never shows it to the
 * model, so without this the model meets the names only as tokens it may sample, and a field no
 * mapping writes yet (the one most requests are about) is a name it has never read. Read from the
 * schema fossil narrowed, so every name here is one fossil gave, and the bench's prompt is what it
 * restores (assistbench `agent2.py`, 17 of 24 with Qwen3 4B).
 */
export function factsOf(schema: Record<string, unknown>): string {
  const edits = (schema.properties as { edits?: { items?: { anyOf?: Branch[] } } } | undefined)?.edits;
  const types = new Map<string, { fields: Set<string>; filled: Set<string>; links: Set<string>; columns: Set<string> }>();
  const of = (type: string) => {
    if (!types.has(type)) types.set(type, { fields: new Set(), filled: new Set(), links: new Set(), columns: new Set() });
    return types.get(type)!;
  };
  for (const { properties: p } of edits?.items?.anyOf ?? []) {
    const action = p.action.enum[0];
    for (const field of p.field?.enum ?? []) {
      const [type, name] = field.split(".");
      const facts = of(type);
      facts.fields.add(name);
      if (action === "drop") facts.filled.add(name);
      if (action === "link") facts.links.add(name);
      for (const column of p.column?.enum ?? []) facts.columns.add(column);
    }
    for (const type of p.type?.enum ?? []) for (const column of p.column?.enum ?? []) of(type).columns.add(column);
  }
  const sorted = (names: Set<string>) => [...names].sort();
  const fields = [...types].map(
    ([type, f]) =>
      `- ${type}: ${sorted(f.fields)
        .map((name) => {
          const notes = [...(f.links.has(name) ? ["a link"] : []), ...(f.filled.has(name) ? [] : ["not filled"])];
          return notes.length > 0 ? `${name} (${notes.join(", ")})` : name;
        })
        .join(", ")}`,
  );
  const columns = [...types].filter(([, f]) => f.columns.size > 0).map(([type, f]) => `- ${type}: ${sorted(f.columns).join(", ")}`);
  return [
    "The types and their fields:",
    ...fields,
    ...(columns.length > 0 ? ["", "The columns each type's rows have:", ...columns] : []),
  ].join("\n");
}

export const editTask = defineTask<EditInput, EditAnswer, Record<string, unknown>>({
  name: "edit",
  // The bench's words (assistbench `agent2.py`): each action by its effect, since the schema that
  // names them is the grammar's and the model never reads it.
  instructions: [
    "You edit a fossil program, which fills the fields of RDF types from source columns. Every edit names a type's field, and applies to every place the program fills that type.",
    "",
    "The edits:",
    "- read: the field takes its value from this column. Adds the field, or changes the column it reads.",
    "- drop: the field is no longer filled.",
    "- link: the field points to another thing, identified by this column.",
    "- language: the text in this field IS ALREADY written in this language (two letters). It tags the text; it never translates.",
    "- keep: keep only the rows where the column compares to the value.",
    "- iri: change the IRI template of a type.",
    "",
    "Make each edit once, and only the edits the request asks for.",
    "Start every answer that edits with `meaning`: one sentence saying what the person wants.",
    "If the request is a question about the data, asks for an explanation, or is too vague to be one edit, answer with `reply`, in words, and make no edit.",
  ].join("\n"),
  context: ({ program, script }) => {
    program.update(script);
    return program.editSchema();
  },
  prompt: ({ request, script }, schema) => `The program:\n\`\`\`fossil\n${script}\`\`\`\n\n${factsOf(schema)}\n\nThe request: ${request}`,
  output: (_, schema) => jsonSchema<EditAnswer>({ anyOf: [schema, REPLY] }),
  verify: [
    (answer, { program, onCheck }) => {
      if (isReply(answer)) return undefined;
      const before = errorsBefore(program);
      const outcome = program.edit(answer.edits);
      onCheck?.(answer, outcome, before);
      return findingsOf(outcome, before);
    },
  ],
});

/** A change fossil made and checked, as the transcript keeps it: what the reader accepts or restores. */
export interface Change {
  meaning: string;
  /** The program before it: the checkpoint's. */
  original: string;
  /** The program after it, as fossil wrote it. */
  text: string;
  textEdits: TextEdit[];
}

/** What the `edit` tool's call holds when fossil accepts a proposal. */
export interface Checked {
  changed: number;
}

/** The words of the Assistant's replies. */
const WORDS = {
  // No count: fossil's text edits are not the diff's chunks, and the editor counts those itself.
  changed: "The change is in the editor: keep or undo it there.",
  failed: "I couldn't make that change in a way fossil accepts:",
  leaves: "fossil notes what it leaves unwritten:",
  unchanged: (edits: readonly Edit[]) =>
    `No change: the program already says ${edits.map(said).join("; ")}. If that is not what you meant, say it another way.`,
};

/**
 * The Assistant as a `ChatTransport`, for `useChat`: each message the person sends is one run of
 * {@link editTask} on the model the request's `body` names (the one picked when it was sent), else `model`, over the program as the editor holds it (`script`). Its checks are
 * `edit` calls, its change a `data-change` part, its words text.
 */
export function editTransport({ model, program, script }: { model: LanguageModel; program: FossilProgram; script: () => string }): ChatTransport<UIMessage> {
  return {
    async sendMessages({ messages, abortSignal, body }) {
      const last = messages.at(-1);
      const request = (last?.parts ?? []).flatMap((p) => (p.type === "text" ? [p.text] : [])).join(" ");
      const original = script();
      return createUIMessageStream({
        // The stream runs in the page, so its failure is the person's to read, not a server's to hide.
        onError: (error) => (error instanceof Error ? error.message : String(error)),
        execute: async ({ writer }) => {
          let calls = 0;
          const say = (text: string) => {
            const id = `text-${Math.random().toString(36).slice(2, 10)}`;
            writer.write({ type: "text-start", id });
            writer.write({ type: "text-delta", id, delta: text });
            writer.write({ type: "text-end", id });
          };
          const proposal = await runTask(
            editTask,
            {
              request,
              program,
              script: original,
              onCheck: (answer, outcome, before) => {
                const toolCallId = `edit-${++calls}`;
                writer.write({ type: "tool-input-available", toolCallId, toolName: "edit", input: answer });
                const wrong = findingsOf(outcome, before);
                if (wrong.length > 0) writer.write({ type: "tool-output-error", toolCallId, errorText: wrong.map((f) => f.message).join("\n") });
                else writer.write({ type: "tool-output-available", toolCallId, output: { changed: outcome.outcome === "edited" ? outcome.textEdits.length : 0 } satisfies Checked });
              },
            },
            { model: (body as { model?: LanguageModel } | undefined)?.model ?? model, signal: abortSignal },
          );
          const answer = proposal.value;
          if (isReply(answer)) return say(answer.reply);
          if (!proposal.verdict.ok) {
            const findings = "findings" in proposal.verdict ? proposal.verdict.findings : [];
            // Each reason once: the transcript's steps already show it at every try that met it.
            return say([WORDS.failed, ...new Set(findings.map((f) => `- ${f.message}`))].join("\n"));
          }
          const before = errorsBefore(program);
          const outcome = program.edit(answer.edits);
          // fossil's refusals, not the answer's list: fossil makes an edit given twice one edit, so each
          // is said once however often the model wrote it.
          if (unchanged(outcome) && outcome.outcome === "refused") return say(WORDS.unchanged(outcome.refused.map((r) => answer.edits[r.edit])));
          if (outcome.outcome !== "edited") return say(WORDS.failed);
          const notices = noticesOf(outcome, before);
          writer.write({
            type: "data-change",
            data: { meaning: answer.meaning, original, text: outcome.text, textEdits: outcome.textEdits } satisfies Change,
          });
          say([answer.meaning, WORDS.changed, ...(notices.length > 0 ? [[WORDS.leaves, ...notices.map((n) => `- ${n}`)].join("\n")] : [])].join("\n\n"));
        },
      }) as ReadableStream<UIMessageChunk>;
    },
    reconnectToStream: () => Promise.resolve(null),
  };
}
