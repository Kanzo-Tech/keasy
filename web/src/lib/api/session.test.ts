import { beforeEach, describe, expect, it, vi } from "vitest";

/** The module, loaded fresh as the browser would: `sessionFetch` passes through without a window. */
async function load() {
  vi.resetModules();
  vi.stubGlobal("window", { addEventListener: () => {} });
  return import("./session");
}

const answer = (status: number) => new Response(status === 200 ? "{}" : null, { status });

describe("a session that ended", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("holds the request that met 401 and sends it again once the session is back", async () => {
    const session = await load();
    const inner = vi.fn<typeof fetch>().mockResolvedValueOnce(answer(401)).mockResolvedValueOnce(answer(200));
    const pending = session.sessionFetch(inner)("/api/v1/graphs");
    await vi.waitFor(() => expect(session.sessionEnded()).toBe(true));
    expect(inner).toHaveBeenCalledTimes(1);

    session.restoreSession();
    expect((await pending).status).toBe(200);
    expect(inner).toHaveBeenCalledTimes(2);
    expect(session.sessionEnded()).toBe(false);
  });

  it("sends a Request's body again, from a clone", async () => {
    const session = await load();
    const bodies: string[] = [];
    const inner = vi.fn<typeof fetch>(async (input) => {
      bodies.push(await (input as Request).text());
      return answer(bodies.length === 1 ? 401 : 200);
    });
    const pending = session.sessionFetch(inner)(new Request("http://x/api/v1/graphs", { method: "POST", body: "{\"a\":1}" }));
    await vi.waitFor(() => expect(session.sessionEnded()).toBe(true));
    session.restoreSession();
    await pending;
    expect(bodies).toEqual(['{"a":1}', '{"a":1}']);
  });

  it("does not send a request while it has ended, and lets its caller give up", async () => {
    const session = await load();
    const inner = vi.fn<typeof fetch>().mockResolvedValue(answer(401));
    void session.sessionFetch(inner)("/api/v1/one").catch(() => {});
    await vi.waitFor(() => expect(session.sessionEnded()).toBe(true));

    const controller = new AbortController();
    const second = session.sessionFetch(inner)("/api/v1/two", { signal: controller.signal });
    controller.abort(new Error("gone"));
    await expect(second).rejects.toThrow("gone");
    expect(inner).toHaveBeenCalledTimes(1);
  });

  it("tells whoever listens when it ends and when it is back", async () => {
    const session = await load();
    const listener = vi.fn();
    session.subscribeSession(listener);
    const inner = vi.fn<typeof fetch>().mockResolvedValueOnce(answer(401)).mockResolvedValue(answer(200));
    const pending = session.sessionFetch(inner)("/api/v1/graphs");
    await vi.waitFor(() => expect(listener).toHaveBeenCalledTimes(1));
    session.restoreSession();
    await pending;
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("passes a 401 through on the server, where no one can sign in", async () => {
    vi.resetModules();
    const session = await import("./session");
    const inner = vi.fn<typeof fetch>().mockResolvedValue(answer(401));
    expect((await session.sessionFetch(inner)("/api/v1/graphs")).status).toBe(401);
  });
});
