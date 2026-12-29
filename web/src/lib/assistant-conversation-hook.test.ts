// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The conversations table, as `PUT /v1/conversations/{id}` keeps it: the client's id, upserted. */
type Stored = { id: string; messages: unknown[]; built: boolean };
const rows = new Map<string, Stored>();
type Init = { params: { path: { id: string } }; body?: { messages: unknown[] } };
const PUT = vi.fn(async (_path: string, { params, body }: Init) => {
  const row = rows.get(params.path.id);
  if (row?.built) throw Object.assign(new Error("built"), { code: "conversation/built" });
  const saved = { id: params.path.id, messages: body!.messages, built: false };
  rows.set(saved.id, saved);
  return { data: saved };
});
const GET = vi.fn(async (_path: string, { params }: Init) => {
  const row = rows.get(params.path.id);
  if (!row) throw Object.assign(new Error("No such conversation"), { code: "conversation/not-found" });
  return { data: row };
});
const $api = {
  queryOptions: (method: string, path: string, init: Init) => ({
    queryKey: [method, path, init],
    queryFn: async () => (await GET(path, init)).data,
  }),
};
vi.mock("@/lib/api/client", () => ({ http: { GET, PUT }, $api }));

const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
vi.mock("@/lib/api/query-client", async () => ({ queryClient: client }));
const client = new QueryClient();
const { useAssistantConversation } = await import("./assistant-conversation");

const question = (id: string) => ({ id, role: "user" as const, parts: [{ type: "text" as const, text: `Question ${id}` }] });

function mount(id?: string) {
  const seen: ReturnType<typeof useAssistantConversation>[] = [];
  function Probe() {
    seen.push(useAssistantConversation(id));
    return null;
  }
  const root = createRoot(document.createElement("div"));
  return { last: () => seen.at(-1)!, render: () => root.render(h(QueryClientProvider, { client }, h(Probe))), root };
}

const signal = new AbortController().signal;

describe("the Assistant's conversation, as the chat keeps it", () => {
  it("is a new id of the client's, read as nothing until its first save, then saved whole", async () => {
    const { last, render, root } = mount();
    await act(async () => render());
    const { id, kept } = last();
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(kept.id).toBe(id);
    expect(await kept.load(id, { signal })).toEqual([]);
    await kept.save(id, [question("1"), question("2")]);
    expect(rows.get(id)!.messages).toEqual([question("1"), question("2")]);
    expect(await kept.load(id, { signal })).toEqual([question("1"), question("2")]);
    act(() => root.unmount());
  });

  it("opens the conversation `?conversation=` names, and says one that is gone", async () => {
    rows.set("kept", { id: "kept", messages: [question("1")], built: false });
    const opened = mount("kept");
    await act(async () => opened.render());
    await vi.waitFor(() => expect(opened.last().pending).toBe(false));
    expect(opened.last()).toMatchObject({ id: "kept", problem: undefined });
    act(() => opened.root.unmount());

    const gone = mount("gone");
    await act(async () => gone.render());
    await vi.waitFor(() => expect(gone.last().problem).toMatchObject({ code: "conversation/not-found" }));
    act(() => gone.root.unmount());
  });

  it("starts again under a new id, and the conversation before it stays kept", async () => {
    rows.set("before", { id: "before", messages: [question("1")], built: false });
    const { last, render, root } = mount("before");
    await act(async () => render());
    await vi.waitFor(() => expect(last().pending).toBe(false));
    await act(async () => last().restart());
    const { id, kept, problem, pending } = last();
    expect(id).not.toBe("before");
    expect(kept.id).toBe(id);
    expect({ problem, pending }).toEqual({ problem: undefined, pending: false });
    expect(await kept.load(id, { signal })).toEqual([]);
    expect(rows.get("before")!.messages).toEqual([question("1")]);
    act(() => root.unmount());
  });
});
