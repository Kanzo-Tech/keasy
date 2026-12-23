// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **A graph is attached as GraphAr, and given back whole.** The views and the SQL reads are
 * `@kanzo-tech/graphar`'s `attach` (held against real graphs in the graphar repository); what
 * is keasy's is the composition around it — where each file is read from, what the attach takes besides
 * the catalog, and what a refusal is called.
 */

class GraphArError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
const attach = vi.fn();
vi.mock("@kanzo-tech/graphar", () => ({ attach, GraphArError }));
vi.mock("@/lib/errors", () => ({
  ClientError: class extends Error {
    constructor(
      readonly code: string,
      readonly title: string,
      detail: string,
      options?: ErrorOptions,
    ) {
      super(detail, options);
    }
  },
}));
const mount = vi.fn();
vi.mock("@fossil-lang/storage", () => ({ mount }));

const { attachJob, GRAPH_ENTRY } = await import("./attach");

const signal = new AbortController().signal;

/** An engine that records the files registered with it. */
function engine() {
  const registered: string[] = [];
  return {
    registered,
    query: vi.fn(),
    registerFileBuffer: vi.fn(async (name: string) => void registered.push(name)),
    dropFiles: vi.fn(async (names: readonly string[]) => void names.forEach((n) => registered.splice(registered.indexOf(n), 1))),
  };
}

beforeEach(() => {
  attach.mockReset();
  mount.mockReset();
  attach.mockResolvedValue({ detach: vi.fn(async () => {}) });
});

describe("a job's graph, attached under its credential", () => {
  const mounted = (prefixes: string[]) => ({
    prefixes,
    files: vi.fn(async (locations: string[]) => locations.map((l) => `lent:${l}`)),
    close: vi.fn(async () => {}),
  });

  it("reads each file at the one prefix the host vended, and releases the credential on detach", async () => {
    const m = mounted(["s3://lake/out/g1/"]);
    mount.mockResolvedValue(m);
    const graph = await attachJob("g1", { engine: engine() as never, host: {} as never, signal });
    expect(mount).toHaveBeenCalledWith(expect.anything(), {}, { job: "g1" }, "read", { signal });
    const resolve = attach.mock.calls[0]![2] as (paths: string[]) => Promise<string[]>;
    expect(await resolve([GRAPH_ENTRY, "vertex/Person/vertex_count"])).toEqual([
      "lent:s3://lake/out/g1/graph.graph.yml",
      "lent:s3://lake/out/g1/vertex/Person/vertex_count",
    ]);
    await graph.detach();
    expect(m.close).toHaveBeenCalledTimes(1);
  });

  it("refuses a job vended more than one prefix, and releases what it mounted", async () => {
    const m = mounted(["s3://a/", "s3://b/"]);
    mount.mockResolvedValue(m);
    await expect(attachJob("g1", { engine: engine() as never, host: {} as never })).rejects.toMatchObject({ code: "storage/ambiguous-prefix" });
    expect(m.close).toHaveBeenCalledTimes(1);
    expect(attach).not.toHaveBeenCalled();
  });

  it("releases the credential when the graph does not attach", async () => {
    const m = mounted(["s3://lake/out/g1/"]);
    mount.mockResolvedValue(m);
    attach.mockRejectedValueOnce(new GraphArError("unreadable", "graph.graph.yml did not read"));
    await expect(attachJob("g1", { engine: engine() as never, host: {} as never })).rejects.toMatchObject({ code: "graph/unreadable" });
    expect(m.close).toHaveBeenCalledTimes(1);
  });
});
