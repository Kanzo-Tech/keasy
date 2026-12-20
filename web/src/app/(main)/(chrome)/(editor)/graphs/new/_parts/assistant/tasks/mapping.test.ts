import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { beforeAll, describe, expect, it } from "vitest";
import type { Model } from "@fossil-lang/types";
import { infer, initFossilWasm } from "@fossil-lang/wasm";
import { fossilCheck, writeProgram } from "./mapping";
import { DESCRIBING, PROFILE } from "./nobel.fixture";

const BASE = "https://acme.example/";
const host = { connections: async () => ({}), credentials: async () => [] };
let model: Model;

beforeAll(async () => {
  const wasm = createRequire(import.meta.url).resolve("@fossil-lang/wasm/pkg/fossil_wasm_bg.wasm");
  await initFossilWasm(readFileSync(wasm));
  ({ model } = await infer(PROFILE, { choices: { "count/affiliations": "link" } }));
});

describe("the program", () => {
  it("is the one fossil writes of the model, checked clean", async () => {
    const program = await writeProgram(model, { base: BASE, check: fossilCheck({ host, engine: DESCRIBING }) });
    expect(program.script).toContain('io.shex("types.shexj")');
    expect(program.script).toContain(`Laureates(id: Int) := "${BASE}id/laureates/{id}"`);
    // The types are kept beside the program, as the ShExJ fossil wrote: never in a store.
    expect(Object.keys(program.documents)).toEqual(["types.shexj"]);
    expect(JSON.parse(program.documents["types.shexj"]!)).toMatchObject({ type: "Schema" });
  });

  it("throws what fossil says when the program does not compile", async () => {
    const broken: Model = { ...model, types: model.types.map((t) => (t.name === model.types[0]!.name ? { ...t, fields: [{ ...t.fields[0]!, column: "nmae" }] } : t)) };
    await expect(writeProgram(broken, { base: BASE, check: fossilCheck({ host, engine: DESCRIBING }) })).rejects.toMatchObject({
      code: "task/unheld",
      title: "The program written for these files does not compile.",
    });
  });
});
