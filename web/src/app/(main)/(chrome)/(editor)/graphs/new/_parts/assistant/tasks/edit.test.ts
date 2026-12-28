import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { beforeAll, describe, expect, it } from "vitest";
import type { UIMessageChunk } from "ai";
import { initFossilWasm, open, type FossilProgram } from "@fossil-lang/wasm";
import { scriptedModel } from "@kanzo-tech/ai/testing";
import { editTransport, errorsBefore, factsOf } from "./edit";

/** The paper's example, fossil's: its program and the shapes it imports. */
const SHAPES = `PREFIX ex:  <http://ex.org/>
PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
ex:Character { ex:name rdf:langString + ; ex:age xsd:integer ? ;
               ex:rides @ex:Mount ? }
ex:Mount     { ex:name rdf:langString + ; ex:species xsd:string }
`;
const PROGRAM = `type { Character, Mount } := io.shex("quijote.shex")

Character(id: Text) := "http://ex.org/{id}"
Mount(id: Text)     := "http://ex.org/{id}"

Person := io.csv("characters.csv")
Beast  := io.csv("mounts.csv")

Mounts : Mount(Beast.id) from Beast
    name     = Beast.name @ "es"
    species  = Beast.species
`;

const host = { connections: async () => ({}), credentials: async () => [] };
let program: FossilProgram;

beforeAll(async () => {
  const wasm = createRequire(import.meta.url).resolve("@fossil-lang/wasm/pkg/fossil_wasm_bg.wasm");
  await initFossilWasm(readFileSync(wasm));
  program = await open("graph.fossil", { host, text: PROGRAM, documents: { "quijote.shex": SHAPES } });
});

/** Every chunk the Assistant writes for one request. */
async function ask(request: string, ...answers: unknown[]): Promise<UIMessageChunk[]> {
  return askOf(program, PROGRAM, request, ...answers);
}

/** The same, over another program. */
async function askOf(on: FossilProgram, text: string, request: string, ...answers: unknown[]): Promise<UIMessageChunk[]> {
  const model = scriptedModel({ turns: answers.map((object) => ({ once: true, reply: { object } })) });
  const transport = editTransport({ model, program: on, script: () => text });
  const stream = await transport.sendMessages({
    trigger: "submit-message",
    chatId: "c",
    messageId: undefined,
    abortSignal: undefined,
    messages: [{ id: "m", role: "user", parts: [{ type: "text", text: request }] }],
  });
  const chunks: UIMessageChunk[] = [];
  for await (const chunk of stream as unknown as AsyncIterable<UIMessageChunk>) chunks.push(chunk);
  return chunks;
}

describe("the Assistant", () => {
  it("sends fossil's refusal back, and hands over the change fossil makes of the next attempt", async () => {
    const chunks = await ask(
      "the mounts' names are in English",
      { meaning: "The mounts' names are English", edits: [{ action: "drop", field: "Mount.age" }] },
      { meaning: "The mounts' names are already English", edits: [{ action: "language", field: "Mount.name", language: "en" }] },
    );
    const calls = chunks.filter((c) => c.type === "tool-input-available" || c.type === "tool-output-error" || c.type === "tool-output-available").map((c) => c.type);
    expect(calls).toEqual(["tool-input-available", "tool-output-error", "tool-input-available", "tool-output-available"]);
    const refused = chunks.find((c) => c.type === "tool-output-error");
    expect(refused && "errorText" in refused && refused.errorText).toContain("the program has no field `Mount.age`");
    const change = chunks.find((c) => c.type === "data-change") as { data: { text: string; original: string; meaning: string } } | undefined;
    expect(change?.data.original).toBe(PROGRAM);
    expect(change?.data.text).toContain('name     = Beast.name @ "en"');
    expect(change?.data.meaning).toBe("The mounts' names are already English");
  });

  it("answers in words what is no change, and changes nothing", async () => {
    const chunks = await ask("who is the oldest character?", { reply: "That is a question about the data: ask it in Discover." });
    expect(chunks.some((c) => c.type === "data-change" || c.type === "tool-input-available")).toBe(false);
    expect(chunks.filter((c) => c.type === "text-delta").map((c) => ("delta" in c ? c.delta : ""))).toEqual(["That is a question about the data: ask it in Discover."]);
  });

  it("takes an edit given twice as one, at the first try", async () => {
    const twice = { action: "language", field: "Mount.name", language: "en" };
    const chunks = await ask("the mounts' names are in English", { meaning: "The mounts' names are English", edits: [twice, twice] });
    expect(chunks.filter((c) => c.type === "tool-output-error")).toEqual([]);
    expect(chunks.filter((c) => c.type === "tool-output-available")).toHaveLength(1);
    expect(chunks.some((c) => c.type === "data-change")).toBe(true);
  });

  it("tells the model each type's fields, the ones not filled, and the columns, from fossil's schema", () => {
    const branch = (action: string, names: Record<string, string[]>) => ({
      properties: { action: { enum: [action] }, ...Object.fromEntries(Object.entries(names).map(([k, v]) => [k, { enum: v }])) },
    });
    const schema = {
      properties: {
        edits: {
          items: {
            anyOf: [
              branch("read", { field: ["Order.product", "Order.total"], column: ["Sales.product", "Sales.total_eur"] }),
              branch("drop", { field: ["Order.product"] }),
              branch("link", { field: ["Order.buyer"], column: ["Sales.product", "Sales.total_eur"] }),
              branch("read", { field: ["Person.city", "Person.name"], column: ["People.city", "People.name"] }),
              branch("drop", { field: ["Person.name"] }),
              branch("iri", { type: ["Person"] }),
            ],
          },
        },
      },
    };
    expect(factsOf(schema)).toBe(
      [
        "The types and their fields:",
        "- Order: buyer (a link, not filled), product, total (not filled)",
        "- Person: city (not filled), name",
        "",
        "The columns each type's rows have:",
        "- Order: Sales.product, Sales.total_eur",
        "- Person: People.city, People.name",
      ].join("\n"),
    );
  });

  describe("over a program half written", () => {
    // `Mounts` never writes `name`, which the shape requires: an error the program has before any change.
    const HALF = PROGRAM.replace('    name     = Beast.name @ "es"\n', "");
    let half: FossilProgram;
    beforeAll(async () => {
      half = await open("half.fossil", { host, text: HALF, documents: { "quijote.shex": SHAPES } });
    });
    const errorsIn = (chunks: UIMessageChunk[]) => chunks.filter((c) => c.type === "tool-output-error");
    const words = (chunks: UIMessageChunk[]) => chunks.filter((c) => c.type === "text-delta").map((c) => ("delta" in c ? c.delta : "")).join("");

    it("accepts a change that brings no error of its own, at the first try", async () => {
      expect(errorsBefore(half).map((d) => d.code)).toEqual(["shape/missing-required-property"]);
      const chunks = await askOf(half, HALF, "the mounts' species are not needed", {
        meaning: "Stop filling the mounts' species",
        edits: [{ action: "drop", field: "Mount.species" }],
      });
      expect(errorsIn(chunks)).toEqual([]);
      expect(chunks.some((c) => c.type === "data-change")).toBe(true);
    });

    it("shows a required field the person asked to stop writing, beside the diff, instead of refusing it", async () => {
      const chunks = await ask("stop filling the mounts' names", {
        meaning: "Stop filling the mounts' names",
        edits: [{ action: "drop", field: "Mount.name" }],
      });
      expect(errorsIn(chunks)).toEqual([]);
      expect(chunks.some((c) => c.type === "data-change")).toBe(true);
      expect(words(chunks)).toMatch(/fossil notes what it leaves unwritten:\n- .*name/);
    });

    it("says which edits are already in the program, not that the request is met, at the first try", async () => {
      const chunks = await ask("the mounts' names are in Spanish", {
        meaning: "The mounts' names are Spanish",
        edits: [{ action: "language", field: "Mount.name", language: "es" }],
      });
      expect(errorsIn(chunks)).toEqual([]);
      expect(chunks.filter((c) => c.type === "tool-output-available")).toHaveLength(1);
      expect(chunks.some((c) => c.type === "data-change")).toBe(false);
      expect(words(chunks)).toBe("No change: the program already says Mount.name is tagged @es. If that is not what you meant, say it another way.");
    });

    it("does not claim a request is met when the model proposed an edit already made for something else", async () => {
      // The GPU test's case: asked to fill a field, the model proposed a line the program already had.
      const chunks = await ask("Fill each character's age from the age column.", {
        meaning: "Fill the characters' age",
        edits: [{ action: "language", field: "Mount.name", language: "es" }],
      });
      expect(chunks.some((c) => c.type === "data-change")).toBe(false);
      expect(words(chunks)).toBe("No change: the program already says Mount.name is tagged @es. If that is not what you meant, say it another way.");
      expect(words(chunks)).not.toMatch(/already does that/);
    });

    it("says an edit the model repeated once, as fossil counts it", async () => {
      const again = { action: "language", field: "Mount.name", language: "es" };
      const chunks = await ask("Fill each character's age from the age column.", { meaning: "Fill the characters' age", edits: [again, again, again] });
      expect(words(chunks)).toBe("No change: the program already says Mount.name is tagged @es. If that is not what you meant, say it another way.");
    });
  });
});
