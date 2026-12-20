// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { scriptOnly, type Program } from "./program";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ENGINE = {};
vi.mock("@kanzo-tech/mosaic/engine", () => ({ engine: async () => ENGINE }));
vi.mock("@/lib/fossil/host", () => ({ host: { name: "keasy" } }));
vi.mock("@/lib/errors", () => ({ toastError: vi.fn() }));
const FILES = new Map([["graph.graph.yml", new Uint8Array([110])]]);
const runInto = vi.fn<(program: Program, options: unknown) => Promise<typeof FILES>>(async () => FILES);
vi.mock("./run", () => ({ runInto }));
type Attached = { name: string; detach: () => Promise<void> };
const attachFiles = vi.fn<(name: string, options: unknown) => Promise<Attached>>(async (name) => ({ name, detach: vi.fn(async () => {}) }));
vi.mock("./attach", () => ({ attachFiles }));

const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { graphKey } = await import("./graph");
const { previewName, previewQuery, usePreview } = await import("./preview");

describe("the assistant's preview", () => {
  it("runs the program into memory, and attaches the files it answered", async () => {
    const client = new QueryClient();
    const graph = await client.fetchQuery(previewQuery(scriptOnly("program")));
    expect(runInto).toHaveBeenCalledWith(scriptOnly("program"), expect.objectContaining({ host: { name: "keasy" }, engine: ENGINE, into: "memory" }));
    expect(attachFiles).toHaveBeenCalledWith(previewName(scriptOnly("program")), expect.objectContaining({ engine: ENGINE, files: FILES }));
    expect(graph).toMatchObject({ name: previewName(scriptOnly("program")), engine: ENGINE });
    expect(client.getQueryData(graphKey(previewName(scriptOnly("program"))))).toBe(graph);
  });

  it("is named by its program: a decision changed is a preview of its own", () => {
    expect(previewName(scriptOnly("program"))).toBe(previewName(scriptOnly("program")));
    expect(previewName(scriptOnly("program"))).not.toBe(previewName(scriptOnly("program changed")));
    expect(previewName(scriptOnly("x"))).toMatch(/^preview-[0-9a-f]{8}$/);
    // A document changed is a program changed, and the same documents in any order are one.
    expect(previewName({ script: "p", documents: { "t.shexj": "a" } })).not.toBe(previewName({ script: "p", documents: { "t.shexj": "b" } }));
    expect(previewName({ script: "p", documents: { a: "1", b: "2" } })).toBe(previewName({ script: "p", documents: { b: "2", a: "1" } }));
  });

  it("is idle with no program, runs, is ready, and keeps the last graph while a changed program runs", async () => {
    const client = new QueryClient();
    const seen: ReturnType<typeof usePreview>[] = [];
    const last = () => seen.at(-1);
    function Probe({ program }: { program: string | null }) {
      seen.push(usePreview(program === null ? null : scriptOnly(program)));
      return null;
    }
    const root = createRoot(document.createElement("div"));
    const render = (program: string | null) => root.render(h(QueryClientProvider, { client }, h(Probe, { program })));
    await act(async () => render(null));
    expect(last()?.state).toBe("idle");

    await act(async () => render("first"));
    await vi.waitFor(() => expect(last()?.state).toBe("ready"));
    const first = (last() as { graph: { name: string } }).graph;
    expect(first.name).toBe(previewName(scriptOnly("first")));

    let land!: () => void;
    attachFiles.mockImplementationOnce(
      (name) => new Promise((resolve) => (land = () => resolve({ name, detach: vi.fn(async () => {}) }))),
    );
    await act(async () => render("second"));
    await vi.waitFor(() => expect(land).toBeTypeOf("function"));
    expect(last()).toMatchObject({ state: "running", graph: first });
    await act(async () => land());
    await vi.waitFor(() => expect(last()).toMatchObject({ state: "ready", graph: { name: previewName(scriptOnly("second")) } }));
    act(() => root.unmount());
  });

  it("fails with the run's problem, and runs again when asked", async () => {
    const client = new QueryClient();
    runInto.mockRejectedValueOnce(new Error("over budget"));
    const seen: ReturnType<typeof usePreview>[] = [];
    const last = () => seen.at(-1);
    function Probe() {
      seen.push(usePreview(scriptOnly("failing")));
      return null;
    }
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(h(QueryClientProvider, { client }, h(Probe))));
    await vi.waitFor(() => expect(last()).toMatchObject({ state: "failed", problem: new Error("over budget") }));
    await act(async () => last()!.rerun());
    await vi.waitFor(() => expect(last()?.state).toBe("ready"));
    act(() => root.unmount());
  });
});
