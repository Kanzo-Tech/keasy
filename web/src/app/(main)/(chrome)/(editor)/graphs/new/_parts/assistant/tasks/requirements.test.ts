import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Graph } from "@kanzo-tech/graphar";

/**
 * Which specs keasy writes from a graph, and that it offers only what Ask's oracles hold. The oracles
 * themselves are `@kanzo-tech/ai`'s, tested there over a graph attached on DuckDB: here `verify` is
 * the verdict the test sets.
 */
const verify = vi.fn(async (...args: unknown[]) => ({ ok: args.length > 0 }));
vi.mock("@kanzo-tech/ai/task", () => ({ verify }));
vi.mock("@kanzo-tech/ai/data", () => ({ ask: {} }));

const { offersOf } = await import("./requirements");

const property = (name: string, type = "VARCHAR") => ({ name, type, primary: false, nullable: false, list: false });

/** The preview's graph of a small Nobel, as `attach` answers it: its types and edge types. */
const GRAPH = {
  vertexTypes: [
    { type: "Laureates", count: 3, table: "", index: "", properties: [property("subject"), property("name"), property("gender"), property("birthDate", "DATE")] },
    { type: "Awards", count: 4, table: "", index: "", properties: [property("subject"), property("year", "BIGINT"), property("category")] },
    { type: "Institutions", count: 2, table: "", index: "", properties: [property("subject"), property("name"), property("city")] },
  ],
  edgeTypes: [
    { name: "Awards_laureate_Laureates", edgeType: "laureate", srcType: "Awards", dstType: "Laureates", count: 4, directed: true, table: "", src: "", dst: "", properties: [] },
  ],
} as unknown as Graph;
const ENGINE = { query: vi.fn() };

const count = (match: unknown, x: string, top?: number) => ({ match, show: { kind: "chart", type: "bar", x, y: { op: "count" } }, ...(top ? { top } : {}) });

beforeEach(() => verify.mockClear());

describe("the questions on offer", () => {
  it("are Ask's specs written from the graph, asked as a person would: the thing an edge reaches, and a property", async () => {
    expect(await offersOf({ graph: GRAPH, engine: ENGINE })).toEqual([
      {
        text: "Which laureate has the most awards?",
        spec: count([{ as: "awards", type: "Awards" }, { edge: "laureate" }, { as: "laureates", type: "Laureates" }], "laureates.name", 10),
      },
      { text: "How are laureates spread over birth date?", spec: count([{ as: "laureates", type: "Laureates" }], "laureates.birthDate") },
      { text: "How are awards split by category?", spec: count([{ as: "awards", type: "Awards" }], "awards.category") },
      { text: "How are institutions split by city?", spec: count([{ as: "institutions", type: "Institutions" }], "institutions.city") },
    ]);
    expect(verify).toHaveBeenCalledWith({}, expect.anything(), expect.objectContaining({ graph: GRAPH, engine: ENGINE }));
  });

  it("offer nothing Ask's oracles do not hold", async () => {
    verify.mockResolvedValue({ ok: false });
    expect(await offersOf({ graph: GRAPH, engine: ENGINE })).toEqual([]);
  });
});
