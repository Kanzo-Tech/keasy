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

import type { EditOutcome, ProgramEdit, TextEdit } from "@fossil-lang/types";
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
  onCheck?: (answer: ProgramEdit, outcome: EditOutcome) => void;
}

const REPLY: JSONSchema7 = {
  type: "object",
  description: "Words, when the request is not a change to the program.",
  properties: { reply: { type: "string" } },
  required: ["reply"],
  additionalProperties: false,
};

/** What fossil says of an outcome that does not hold, as the Task's findings. */
export function findingsOf(outcome: EditOutcome): Finding<string>[] {
  if (outcome.outcome === "refused") {
    return outcome.refused.map((r) => ({ severity: "violation" as const, rule: { id: r.code, label: r.code }, message: r.message, place: `/edits/${r.edit}` }));
  }
  return outcome.diagnostics
    .filter((d) => d.severity === 1)
    .map((d) => ({ severity: "violation" as const, rule: { id: d.code, label: d.title }, message: `Line ${d.range.start.line + 1}: ${d.message}`, place: "/edits" }));
}

export const editTask = defineTask<EditInput, EditAnswer, Record<string, unknown>>({
  name: "edit",
  instructions: [
    "You change a fossil program, which fills the fields of RDF types from the columns of its sources.",
    "Answer with the edits that make the change the person asks for. Each edit names a type's field and applies to every mapping of that type.",
    "Write `meaning` first: one sentence saying what the person wants.",
    "If the request is a question about the data, asks for an explanation, or is too vague to be one change, answer with `reply`, in words, and make no edit.",
  ].join("\n"),
  context: ({ program, script }) => {
    program.update(script);
    return program.editSchema();
  },
  prompt: ({ request, script }) => `The program:\n\`\`\`fossil\n${script}\`\`\`\n\nThe request: ${request}`,
  output: (_, schema) => jsonSchema<EditAnswer>({ anyOf: [schema, REPLY] }),
  verify: [
    (answer, { program, onCheck }) => {
      if (isReply(answer)) return undefined;
      const outcome = program.edit(answer.edits);
      onCheck?.(answer, outcome);
      return findingsOf(outcome);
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
};

/**
 * The Assistant as a `ChatTransport`, for `useChat`: each message the person sends is one run of
 * {@link editTask} on `model`, over the program as the editor holds it (`script`). Its checks are
 * `edit` calls, its change a `data-change` part, its words text.
 */
export function editTransport({ model, program, script }: { model: LanguageModel; program: FossilProgram; script: () => string }): ChatTransport<UIMessage> {
  return {
    async sendMessages({ messages, abortSignal }) {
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
              onCheck: (answer, outcome) => {
                const toolCallId = `edit-${++calls}`;
                writer.write({ type: "tool-input-available", toolCallId, toolName: "edit", input: answer });
                const wrong = findingsOf(outcome);
                if (wrong.length > 0) writer.write({ type: "tool-output-error", toolCallId, errorText: wrong.map((f) => f.message).join("\n") });
                else if (outcome.outcome === "edited") writer.write({ type: "tool-output-available", toolCallId, output: { changed: outcome.textEdits.length } satisfies Checked });
              },
            },
            { model, signal: abortSignal },
          );
          const answer = proposal.value;
          if (isReply(answer)) return say(answer.reply);
          if (!proposal.verdict.ok) {
            const findings = "findings" in proposal.verdict ? proposal.verdict.findings : [];
            return say([WORDS.failed, ...findings.map((f) => `- ${f.message}`)].join("\n"));
          }
          const outcome = program.edit(answer.edits);
          if (outcome.outcome !== "edited") return say(WORDS.failed);
          writer.write({
            type: "data-change",
            data: { meaning: answer.meaning, original, text: outcome.text, textEdits: outcome.textEdits } satisfies Change,
          });
          say(`${answer.meaning}\n\n${WORDS.changed}`);
        },
      }) as ReadableStream<UIMessageChunk>;
    },
    reconnectToStream: () => Promise.resolve(null),
  };
}
