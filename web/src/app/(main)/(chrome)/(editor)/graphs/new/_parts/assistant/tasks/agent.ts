/**
 * **The Assistant**: an AI SDK `ToolLoopAgent` that writes the program, as a coding agent writes a
 * file — Zed's, Claude Code's. Its one tool, `write`, takes the whole program; fossil checks it and
 * the tool answers fossil's errors, which the agent fixes in its next step. Starting from an empty
 * program and changing one that maps already are the same request: the text is the vocabulary, and
 * fossil, which reads it, is the only judge. What it wrote last without an error reaches the editor
 * as a diff to keep or undo.
 *
 * Any model the AI SDK can ask runs it the same way, the page's and the workspace's alike: there is
 * no second path for a smaller one. How often each gets a request right is measured, not made up
 * for in code here.
 *
 * What it reads besides the program: the shapes each imported document declares, as written, and
 * the columns of each source fossil described — names only, never a row, which is what the badge
 * under the composer says goes.
 *
 * fossil's check is keasy's one (`lib/fossil/check.ts`): the sources described before the program is
 * checked, so a column the files lack is an error the agent reads, and a file whose columns could
 * not be read is one too — never a program that passed on columns nobody read.
 */

import type { Diagnostic } from "@fossil-lang/types";
import type { Checked } from "@/lib/fossil/check";
import { createAgentUIStream, isStepCount, jsonSchema, type ChatTransport, type LanguageModel, tool, ToolLoopAgent, type UIMessage, type UIMessageChunk } from "ai";

/** What the agent reads beside the program: each document's text by its reference, each source's columns by its binding. */
export interface Context {
  documents: Readonly<Record<string, string>>;
  columns: Readonly<Record<string, readonly string[]>>;
}

/**
 * What the `write` tool answers: the program checked clean, or fossil's errors in it, as fossil
 * gives them — the step draws them on its program, where the editor draws its own. The model reads
 * them as lines (`toModelOutput`).
 */
export type Written = { ok: true } | { errors: Diagnostic[] };

/** The files a person picked for a request, as a message's `data-files` part: the line that reads each. */
export interface Files {
  lines: string[];
}

/** A program the agent wrote, as the transcript keeps it: what the reader keeps or restores. */
export interface Change {
  /** The program before the request: the checkpoint's. */
  original: string;
  /** The program the agent wrote last that fossil checked clean. */
  text: string;
}

/**
 * Steps before the agent stops: a write, its errors, a rewrite, and so on. Enough for a program
 * written from nothing and two rounds of fixes; past it, what fossil said last is the answer.
 */
const STEPS = 8;

/**
 * The language, by fossil's own example (`crates/fossil-sql/examples/quijote`, the paper's), and
 * what each line of it is. The model has never read fossil, and a grammar is not how a person
 * learns one either.
 */
const INSTRUCTIONS = `You write programs in fossil, a language that maps source files to an RDF graph. An example of a whole program, about other files than the person's:

\`\`\`fossil
type { Character, Mount } := io.shex("quijote.shex")

Character(id: Text) := "http://ex.org/{id}"
Mount(id: Text)     := "http://ex.org/{id}"

Person := io.csv("characters.csv")
Name   := io.csv("names.csv", types = { lang: Lang })
Beast  := io.csv("mounts.csv")

Characters : Character(Person.id) from Person.join(Name, on = Person.id == Name.who)
    name     = Name.text @ Name.lang
    age      = Person.age
    rides    = Mount(Person.mount)

Mounts : Mount(Beast.id) from Beast
    name     = Beast.name @ "es"
    species  = Beast.species
\`\`\`

- \`type { A, B } := io.shex("…")\` imports the shapes A and B, by name, from a shape document. Every type is imported; a program declares none.
- \`A(id: Text) := "…/{id}"\` is a type's constructor: the IRI of each of its nodes, its parameters written as {name}. Each type has one.
- \`Source := io.csv("…")\` reads a file's rows under a name.
- \`Mapping : A(Source.column) from Source\` makes one node of A per row, identified by that column, and each indented line fills one field of A's shape from a column. A field that points to another type is that type's constructor over a column: \`rides = Mount(Person.mount)\`. \`@ "es"\` tags a text with its language.
- \`from Source.where(Source.column > 1)\` keeps only the rows where the comparison holds; \`from A.join(B, on = A.x == B.y)\` reads two files together.

Write the whole program with the write tool, every line of it, keeping what the person did not ask to change as it is. fossil checks it and answers its errors: fix each one and write it again, until it answers ok. Then say in one or two sentences what you changed. If the request asks nothing of the program (a question, a translation of the data), answer in words and do not write.`;

/** Each document as the agent reads it, then each source's columns. */
export function contextOf({ documents, columns }: Context): string {
  return [
    ...Object.entries(documents).map(([reference, text]) => `The shape document ${reference}:\n\`\`\`\n${text.trim()}\n\`\`\``),
    ...Object.entries(columns).map(([binding, names]) => `The columns of ${binding}: ${names.join(", ")}`),
  ].join("\n\n");
}

/**
 * The program in the editor as this request is sent, with fossil's errors in it — or that there is
 * none. It goes at the end of the request, not in the instructions: the transcript holds the programs
 * the agent wrote before, and the person may have changed the text since, saved or not. Told the
 * program once, above a transcript whose last write was clean, a model took that write for the text
 * and answered that there was nothing to fix (Ángel, 2026-12-30) — Zed's agent likewise sends what the
 * person attached as "up-to-date" with the message, and tells it when a file changed since it read it.
 * Told "the program as it is now" over an empty block, a small model took the example for it.
 */
export const programNow = (original: string, errors: readonly string[] = []) =>
  original.trim() === ""
    ? "There is no program yet: the editor is empty. Write the person's program from nothing."
    : [
        `The program in the editor now, as the person left it. It may differ from what you wrote before: start from this text.\n\`\`\`fossil\n${original}\`\`\``,
        ...(errors.length > 0 ? [`fossil's errors in it:\n${errors.join("\n")}`] : []),
      ].join("\n\n");

/** fossil's errors, as the tool answers them: where, what, and fossil's help when it has one. */
const errorsOf = (diagnostics: readonly Diagnostic[]) =>
  diagnostics.filter((d) => d.severity === 1).map((d) => `Line ${d.range.start.line + 1}: ${d.message}${d.help ? ` (help: ${d.help})` : ""}`);

/** keasy's check of a program's text (`lib/fossil/check.ts`), as the agent asks it. */
export type Check = (text: string, signal?: AbortSignal) => Promise<Checked>;

/**
 * The agent, checking each program it writes with `check`. `wrote` hears each program fossil checked
 * clean. The program it starts from is in the request (`programNow`).
 */
export function assistantAgent({
  model,
  check,
  context,
  wrote,
  signal,
}: {
  model: LanguageModel;
  check: Check;
  context: Context;
  wrote: (text: string) => void;
  signal?: AbortSignal;
}) {
  const facts = contextOf(context);
  return new ToolLoopAgent({
    model,
    instructions: [INSTRUCTIONS, ...(facts ? [facts] : [])].join("\n\n"),
    stopWhen: isStepCount(STEPS),
    tools: {
      write: tool({
        description: "Write the whole program. fossil checks it and answers ok, or the errors to fix.",
        inputSchema: jsonSchema<{ program: string }>({
          type: "object",
          properties: { program: { type: "string" } },
          required: ["program"],
          additionalProperties: false,
        }),
        execute: async ({ program: text }): Promise<Written> => {
          const errors = (await check(text, signal)).diagnostics.filter((d) => d.severity === 1);
          if (errors.length > 0) return { errors };
          wrote(text);
          return { ok: true };
        },
        toModelOutput: ({ output }) => ({ type: "json", value: "ok" in output ? { ok: true } : { errors: errorsOf(output.errors) } }),
      }),
    },
  });
}

/**
 * The answer to a turn whose last program fossil refused, said by the app and not the model, whose
 * words then may describe a change the editor does not hold («changed to person_id», 2026-12-29):
 * one fixed clause, then fossil's first error as fossil words it, and its help as a second sentence (Ángel,
 * 2026-12-30). An error that reads badly is fixed in fossil, not reworded here. What would reverse
 * it: an answer people need more than one error to act on; the rest are in the turn's steps.
 */
export const failed = ({ message, help }: Diagnostic) =>
  `I couldn't write a valid program: ${message}.${help ? ` ${help.charAt(0).toUpperCase()}${help.slice(1)}.` : ""}`;

/** What the agent reads beside a program's text, and the files picked for the request: `read.ts`. */
export type Read = (text: string, signal?: AbortSignal) => Promise<Context>;

/**
 * The Assistant as a `ChatTransport`, for `useChat`: each message is one run of the agent on `model`, over the
 * program as the editor holds it (`script`), each program checked by `check`. The program it wrote last that fossil checked clean
 * goes in a `data-change` part, for the editor to show as a diff.
 */
export function assistantTransport({
  model,
  check,
  script,
  read,
  onError = (error) => (error instanceof Error ? error.message : String(error)),
}: {
  model: LanguageModel;
  check: Check;
  script: () => string;
  read: Read;
  /** What a failure is written into the stream as: `useTransportChat`'s, which keeps the value. */
  onError?: (error: unknown) => string;
}): ChatTransport<UIMessage> {
  return {
    async sendMessages({ messages, abortSignal }) {
      const original = script();
      // The files picked for this request, by the lines that read them: what the agent reads too.
      const picked = (messages.at(-1)?.parts ?? []).flatMap((p) => (p.type === "data-files" ? (p as { data: Files }).data.lines : []));
      const context = await read([original, ...picked].join("\n"), abortSignal);
      const errors = original.trim() === "" ? [] : errorsOf((await check(original, abortSignal)).diagnostics);
      // The program goes with the request, for the agent only: the transcript kept is the person's.
      const last = messages.at(-1);
      const asked: UIMessage[] = last
        ? [...messages.slice(0, -1), { ...last, parts: [...last.parts, { type: "data-program", data: { text: original, errors } }] }]
        : messages;
      let written: string | undefined;
      const agent = assistantAgent({
        model,
        check,
        context,
        ...(abortSignal ? { signal: abortSignal } : {}),
        wrote: (text) => {
          written = text;
        },
      });
      const stream = await createAgentUIStream({
        agent,
        uiMessages: asked,
        abortSignal,
        convertDataPart: (part) => {
          if (part.type === "data-files") return { type: "text", text: `Read these files in the program, each by its line:\n${(part.data as Files).lines.join("\n")}` };
          if (part.type === "data-program") {
            const { text, errors } = part.data as { text: string; errors: string[] };
            return { type: "text", text: programNow(text, errors) };
          }
          return undefined;
        },
        // The stream runs in the page, so its failure is the person's to read, not a server's to hide.
        onError,
      });
      // The `write` calls of the turn, and the model's words after one fossil refused: held until it
      // writes again, which makes them words on the way, or the turn ends, which drops them for `failed`.
      const writes = new Set<string>();
      let held: UIMessageChunk[] | undefined;
      let refused: Diagnostic | undefined;
      return (stream as ReadableStream<UIMessageChunk>).pipeThrough(
        new TransformStream<UIMessageChunk, UIMessageChunk>({
          transform: (chunk, out) => {
            if (chunk.type === "tool-input-start" && held) {
              for (const c of held) out.enqueue(c);
              held = undefined;
            }
            if (chunk.type === "tool-input-available" && chunk.toolName === "write") writes.add(chunk.toolCallId);
            if (held && (chunk.type === "text-start" || chunk.type === "text-delta" || chunk.type === "text-end")) {
              held.push(chunk);
              return;
            }
            if (chunk.type === "finish") {
              if (held && refused) {
                out.enqueue({ type: "text-start", id: "failed" });
                out.enqueue({ type: "text-delta", id: "failed", delta: failed(refused) });
                out.enqueue({ type: "text-end", id: "failed" });
              }
              // The change goes before the message ends, so the message that made it carries it.
              if (written !== undefined && written !== original) out.enqueue({ type: "data-change", data: { original, text: written } satisfies Change });
            }
            out.enqueue(chunk);
            if (chunk.type === "tool-output-available" && writes.has(chunk.toolCallId)) {
              const output = chunk.output as Written;
              refused = "errors" in output ? output.errors[0] : undefined;
              held = refused ? [] : undefined;
            }
          },
        }),
      );
    },
    reconnectToStream: () => Promise.resolve(null),
  };
}
