import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { beforeAll, describe, expect, it } from "vitest";
import type { UIMessage, UIMessageChunk } from "ai";
import { initFossilWasm, open, type FossilProgram } from "@fossil-lang/wasm";
import { scriptedModel } from "@kanzo-tech/ai/testing";
import { promptOf } from "@kanzo-tech/testing";
import { assistantTransport, type Context, programNow } from "./agent";

/** The paper's example, fossil's: its shapes, and its program before anything maps. */
const SHAPES = `PREFIX ex:  <http://ex.org/>
PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
ex:Character { ex:name rdf:langString + ; ex:age xsd:integer ? ;
               ex:rides @ex:Mount ? }
ex:Mount     { ex:name rdf:langString + ; ex:species xsd:string }
`;
const EMPTY = `type { Character, Mount } := io.shex("quijote.shex")

Beast := io.csv("mounts.csv")
`;
const BROKEN = `${EMPTY}
Mounts : Mount(Beast.id) from Beast
    name = Beast.name @ "es"
    species = Beast.species
`;
const WRITTEN = `type { Character, Mount } := io.shex("quijote.shex")

Mount(id: Text) := "http://ex.org/{id}"

Beast := io.csv("mounts.csv")

Mounts : Mount(Beast.id) from Beast
    name = Beast.name @ "es"
    species = Beast.species
`;

/** fossil's first error in BROKEN, as the Assistant answers it: fossil's words, its help the second sentence. */
const NO_CONSTRUCTOR =
  "I couldn't write a valid program: Mount has no constructor, so `Mount(…)` builds no identity. A type's identity is its constructor: `Mount(id: Text) := \"https://example.org/{id}\"`.";

const host = { connections: async () => ({}), credentials: async () => [] };
const CONTEXT: Context = { documents: { "quijote.shex": SHAPES }, columns: { "mounts.csv": ["id", "name", "species"] } };
let program: FossilProgram;

beforeAll(async () => {
  const wasm = createRequire(import.meta.url).resolve("@fossil-lang/wasm/pkg/fossil_wasm_bg.wasm");
  await initFossilWasm(readFileSync(wasm));
  program = await open("graph.fossil", { host, text: EMPTY, documents: { "quijote.shex": SHAPES } });
});

/** Every chunk the Assistant writes for one message, the model answering `turns` in order; what it read, and what it was told. */
async function ask(parts: UIMessage["parts"], ...turns: unknown[]) {
  const model = scriptedModel({ turns: turns.map((reply) => ({ once: true, reply })) } as never);
  const read: string[] = [];
  const transport = assistantTransport({
    model,
    // fossil's diagnostics but for the sources it has not described: these files have no store to
    // describe them from, and `check.test.ts` has keasy's check, which does.
    check: async (text) => {
      program.update(text);
      return { diagnostics: (await program.diagnostics()).filter((d) => d.code !== "source/not-described"), columns: {} };
    },
    script: () => EMPTY,
    read: async (text) => {
      read.push(text);
      return CONTEXT;
    },
  });
  const stream = await transport.sendMessages({
    trigger: "submit-message",
    chatId: "c",
    messageId: undefined,
    abortSignal: undefined,
    messages: [{ id: "m", role: "user", parts }],
  });
  const chunks: UIMessageChunk[] = [];
  for await (const chunk of stream as unknown as AsyncIterable<UIMessageChunk>) chunks.push(chunk);
  return { chunks, read, told: model.doStreamCalls.map((c) => promptOf(c as never)) };
}

const changeIn = (chunks: UIMessageChunk[]) => (chunks.find((c) => c.type === "data-change") as { data: { original: string; text: string } } | undefined)?.data;
const said = (chunks: UIMessageChunk[]) => chunks.flatMap((c) => (c.type === "text-delta" ? [c.delta] : [])).join("");
const outputs = (chunks: UIMessageChunk[]) => chunks.flatMap((c) => (c.type === "tool-output-available" ? [c.output] : []));

describe("the Assistant", () => {
  it("writes a program from one that maps nothing: fossil's errors go back, and the clean one is the change", async () => {
    const { chunks } = await ask(
      [{ type: "text", text: "Map the mounts" }],
      { tool: "write", input: { program: BROKEN } },
      { tool: "write", input: { program: WRITTEN } },
      { text: "I mapped each mount, with its name in Spanish and its species." },
    );
    const [first, second] = outputs(chunks) as [{ errors: { message: string }[] }, { ok: true }];
    expect(first.errors.map((e) => e.message).join("\n")).toMatch(/Mount/);
    expect(second).toEqual({ ok: true });
    expect(changeIn(chunks)).toEqual({ original: EMPTY, text: WRITTEN });
  });

  it("answers in words a request that asks nothing of the program, and changes nothing", async () => {
    const { chunks } = await ask([{ type: "text", text: "who is the oldest character?" }], { text: "That is a question about the data: ask it in Discover." });
    expect(chunks.some((c) => c.type === "data-change" || c.type === "tool-input-available")).toBe(false);
  });

  it("hands over nothing when no program it wrote checked clean, and answers fossil's first error in place of the model's words", async () => {
    const { chunks } = await ask([{ type: "text", text: "Map the mounts" }], { tool: "write", input: { program: BROKEN } }, { text: "I mapped the mounts." });
    expect(changeIn(chunks)).toBeUndefined();
    expect(said(chunks)).toBe(NO_CONSTRUCTOR);
  });

  it("keeps the model's words when it fixed what fossil refused", async () => {
    const { chunks } = await ask(
      [{ type: "text", text: "Map the mounts" }],
      { tool: "write", input: { program: BROKEN } },
      { tool: "write", input: { program: WRITTEN } },
      { text: "I mapped the mounts." },
    );
    expect(changeIn(chunks)).toEqual({ original: EMPTY, text: WRITTEN });
    expect(said(chunks)).toBe("I mapped the mounts.");
  });

  it("answers fossil's first error when the last try failed after a clean one, which is the change", async () => {
    const { chunks } = await ask(
      [{ type: "text", text: "Map the mounts" }],
      { tool: "write", input: { program: WRITTEN } },
      { tool: "write", input: { program: BROKEN } },
      { text: "I renamed the mounts." },
    );
    expect(changeIn(chunks)).toEqual({ original: EMPTY, text: WRITTEN });
    expect(said(chunks)).toBe(NO_CONSTRUCTOR);
  });

  it("tells the model the program, the shapes, the columns, and the files picked, which it reads too", async () => {
    const line = 'Person := io.csv("characters.csv")';
    const { read, told } = await ask(
      [
        { type: "text", text: "Map the characters too" },
        { type: "data-files", data: { lines: [line] } },
      ],
      { text: "Done." },
    );
    expect(read).toEqual([`${EMPTY}\n${line}`]);
    expect(told[0]).toContain(EMPTY.trim());
    expect(told[0]).toContain("ex:Mount     { ex:name rdf:langString +");
    expect(told[0]).toContain("The columns of mounts.csv: id, name, species");
    expect(told[0]).toContain(`Read these files in the program, each by its line:\n${line}`);
  });

  it("says when there is no program, so the example is not taken for it", () => {
    expect(programNow("  \n")).toMatch(/There is no program yet/);
    expect(programNow("x := io.csv(\"a.csv\")\n")).toMatch(/^The program in the editor now, as the person left it\./);
  });

  it("asks from the editor's text and its errors, not the program it wrote last, when the person changed it since", async () => {
    // Ángel's case (2026-12-30): fixed by the Assistant, broken again by hand and not saved, then
    // "fix it again" — answered that its last version already passed, from the transcript.
    const model = scriptedModel({ turns: [{ once: true, reply: { text: "Fixed." } }] } as never);
    const transport = assistantTransport({
      model,
      check: async (text) => {
        program.update(text);
        return { diagnostics: await program.diagnostics(), columns: {} };
      },
      script: () => BROKEN,
      read: async () => CONTEXT,
    });
    const before: UIMessage[] = [
      { id: "1", role: "user", parts: [{ type: "text", text: "Map the mounts" }] },
      {
        id: "2",
        role: "assistant",
        parts: [
          { type: "tool-write", toolCallId: "w", state: "output-available", input: { program: WRITTEN }, output: { ok: true } },
          { type: "text", text: "Done." },
        ],
      } as UIMessage,
      { id: "3", role: "user", parts: [{ type: "text", text: "Fix it again" }] },
    ];
    const stream = await transport.sendMessages({ trigger: "submit-message", chatId: "c", messageId: undefined, abortSignal: undefined, messages: before });
    await Array.fromAsync(stream as unknown as AsyncIterable<UIMessageChunk>);
    const told = promptOf(model.doStreamCalls[0] as never);
    const asked = told.slice(told.lastIndexOf("Fix it again"));
    expect(asked).toContain(BROKEN.trim());
    expect(asked).toMatch(/fossil's errors in it:\nLine \d+: /);
    // The transcript the person keeps is not written to.
    expect(before[2]!.parts).toHaveLength(1);
  });
});
