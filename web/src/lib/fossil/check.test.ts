import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { DuckDBInstance } from "@duckdb/node-api";
import { initFossilStorage } from "@fossil-lang/storage";
import type { Engine } from "@kanzo-tech/mosaic/engine";
import { initFossilWasm, open } from "@fossil-lang/wasm";
import { beforeAll, describe, expect, it } from "vitest";

import type { UIMessageChunk } from "ai";
import { scriptedModel } from "@kanzo-tech/ai/testing";
import { assistantTransport } from "@/app/(main)/(chrome)/(member)/graphs/new/_parts/assistant/tasks/agent";

import { check, checkOn } from "./check";

/**
 * keasy's one check against the files Ángel's first graph was built from: the e2e stack's shop —
 * `shop.shex`, `orders.csv`, `people.csv` — on native DuckDB, the page's engine's SQL. The program
 * the Assistant wrote then, on columns nobody had read, passed fossil and failed the run.
 */
const FIXTURES = path.resolve(__dirname, "../../../../e2e/fixtures");
/** The files' store, as a public URL fossil reads without a credential; the engine reads it from disk. */
const STORE = "https://store.test/";

const require_ = createRequire(import.meta.url);

/** DuckDB's answer as an Arrow table, as far as fossil's profile reads one: each field's name and type, and its cells. */
function tableOf(names: string[], types: string[], rows: Record<string, unknown>[]) {
  const typeOf = (t: string) =>
    t === "VARCHAR" ? { typeId: 5 } : t === "BIGINT" ? { typeId: 2, bitWidth: 64, isSigned: true } : t === "DOUBLE" ? { typeId: 3, precision: 2 } : t === "DATE" ? { typeId: 8, unit: 0 } : t === "BOOLEAN" ? { typeId: 6 } : { typeId: 5 };
  return {
    numRows: rows.length,
    schema: { fields: names.map((name, i) => ({ name, nullable: true, type: typeOf(types[i]!) })) },
    getChild: (name: string) => (names.includes(name) ? { get: (i: number) => rows[i]?.[name] } : null),
  };
}

async function nodeEngine(): Promise<Engine> {
  const db = await DuckDBInstance.create(":memory:");
  const conn = await db.connect();
  return {
    async query(sql: string) {
      const r = await conn.runAndReadAll(sql.replaceAll(STORE, `${FIXTURES}/data/`));
      return tableOf(r.columnNames(), r.columnTypes().map(String), r.getRowObjectsJS() as Record<string, unknown>[]);
    },
  } as unknown as Engine;
}

const host = { connections: async () => ({ shop: STORE }), credentials: async () => [] };
const SHAPES = fs.readFileSync(`${FIXTURES}/vocab/shop.shex`, "utf8");

/** The program on `id`, `total` and `buyer`, as the Assistant guessed them, or on the files' own columns (`total_eur` a DOUBLE, said a decimal as `e2e/support/stack/api.ts` says it). */
const program = (own: boolean) => `type { Person, Order } := io.shex("shop.shex")

Person(id: Text) := "https://example.org/person/{id}"
Order(id: Text)  := "https://example.org/order/{id}"

orders := io.csv("${STORE}orders.csv")
people := io.csv("${STORE}people.csv")

People : Person(people.${own ? "person_id" : "id"}) from people
    type    = "https://example.org/Person"
    name    = people.name
    email   = people.email
    city    = people.city
    country = people.country

Orders : Order(orders.${own ? "order_id" : "id"}) from orders
    type     = "https://example.org/Order"
    product  = orders.product
    quantity = orders.quantity
    total    = ${own ? `parse.decimal("{orders.total_eur}")` : "orders.total"}
    buyer    = Person(orders.${own ? "person_id" : "buyer"})
`;

let engine: Engine;
beforeAll(async () => {
  await initFossilWasm(fs.readFileSync(require_.resolve("@fossil-lang/wasm/pkg/fossil_wasm_bg.wasm")));
  await initFossilStorage(fs.readFileSync(require_.resolve("@fossil-lang/storage/pkg/fossil_storage_wasm_bg.wasm")));
  engine = await nodeEngine();
});

const opened = () => open("graph.fossil", { host, documents: { "shop.shex": SHAPES } });
const errors = (d: { severity: number; message: string }[]) => d.filter((x) => x.severity === 1).map((x) => x.message);

describe("keasy's check of a program", () => {
  it("refuses a column the files do not have, once it has read them", async () => {
    const p = await opened();
    const text = program(false);
    p.update(text);
    // Before they are read, fossil checks nothing read from them, and says so as an error.
    expect(errors(await p.diagnostics())).toEqual([
      "the columns of `orders` are not known, so nothing read from it is checked",
      "the columns of `people` are not known, so nothing read from it is checked",
    ]);
    const { diagnostics, plan } = await check(p, text, { engine });
    expect(errors(diagnostics)).toEqual(["`id` is not a field of `people`", "`id` is not a field of `orders`", "`total` is not a field of `orders`", "`buyer` is not a field of `orders`"]);
    expect(plan).toBeUndefined();
  });

  it("passes the program on the files' own columns, with its plan, and names each source's columns", async () => {
    const { diagnostics, plan, columns } = await check(await opened(), program(true), { engine });
    expect(errors(diagnostics)).toEqual([]);
    expect(plan?.vertices.length).toBeGreaterThan(0);
    expect(columns.orders).toEqual(["order_id", "person_id", "product", "quantity", "total_eur", "ordered_on"]);
  });

  it("refuses a program whose files' columns could not be read, never calling it valid", async () => {
    const text = program(true).replaceAll(STORE, "@nowhere/");
    const { diagnostics } = await check(await opened(), text, { engine });
    expect(errors(diagnostics).length).toBe(2);
  });

  it("is the Assistant's: columns it guessed go back as errors, the columns it reads are the files', and only the program on them reaches the editor", async () => {
    const check = checkOn(await opened(), async () => engine);
    const model = scriptedModel({ turns: [{ tool: "write", input: { program: program(false) } }, { tool: "write", input: { program: program(true) } }, { text: "Done." }].map((reply) => ({ once: true, reply })) } as never);
    const transport = assistantTransport({ model, check, script: () => "", read: async (text, signal) => ({ documents: {}, columns: (await check(text, signal)).columns }) });
    const lines = [`orders := io.csv("${STORE}orders.csv")`, `people := io.csv("${STORE}people.csv")`];
    const stream = await transport.sendMessages({
      trigger: "submit-message",
      chatId: "c",
      messageId: undefined,
      abortSignal: undefined,
      messages: [{ id: "m", role: "user", parts: [{ type: "text", text: "Build a graph of the people and their orders" }, { type: "data-files", data: { lines } } as never] }],
    });
    const chunks: UIMessageChunk[] = [];
    for await (const chunk of stream as unknown as AsyncIterable<UIMessageChunk>) chunks.push(chunk);
    const [guessed, own] = chunks.flatMap((c) => (c.type === "tool-output-available" ? [c.output] : [])) as [{ errors: { message: string }[] }, { ok: true }];
    expect(guessed.errors.map((e) => e.message).join("\n")).toContain("`buyer` is not a field of `orders`");
    expect(own).toEqual({ ok: true });
    expect(JSON.stringify(model.doStreamCalls[0])).toContain("The columns of orders: order_id, person_id, product, quantity, total_eur, ordered_on");
    // The model reads the errors as lines, where and what.
    expect(JSON.stringify(model.doStreamCalls[1])).toContain("Line 21: `buyer` is not a field of `orders`");
    expect(chunks.find((c) => c.type === "data-change")).toMatchObject({ data: { original: "", text: program(true) } });
  });
});
