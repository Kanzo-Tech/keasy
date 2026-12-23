// @vitest-environment happy-dom
import { act, createElement, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The page as its effect sees it: the graph's status, and whether this tab ran it. What it draws is
// not under test.
const state = vi.hoisted(() => ({ status: "idle" as string, ran: new Set<string>(), replace: vi.fn() }));
vi.mock("@kanzo-tech/navigation/next", () => ({ useRouter: () => ({ replace: state.replace }) }));
vi.mock("./_parts/use-graph", () => ({ useGraph: (id: string) => ({ id, status: state.status, started_at: null }) }));
vi.mock("./_parts/use-browser-graph-runner", () => ({ takeRun: (id: string) => state.ran.delete(id) }));
vi.mock("./_parts/overview", () => ({ Overview: () => null, OverviewLoading: () => null }));
vi.mock("@/components/summary", () => ({ Summary: () => null, SummaryCopy: () => null }));
vi.mock("@/components/problem-view", () => ({ ProblemView: () => null }));
vi.mock("@/lib/graphs", () => ({ isRunning: (s: string) => s === "running", runProblem: () => null }));

const { default: GraphPage } = await import("./page");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  state.replace.mockClear();
  state.ran.clear();
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(() => act(() => root.unmount()));

const params = Promise.resolve({ id: "g" });
const render = () => act(async () => root.render(createElement(Suspense, null, createElement(GraphPage, { params }))));

describe("the graph's page, once a run ends", () => {
  it("opens Discover for a run this tab started that ended before the page saw it under way", async () => {
    // New graph's build: four seconds, over by the time the page it opened has loaded.
    state.ran.add("g");
    state.status = "completed";
    await render();
    expect(state.replace).toHaveBeenCalledWith("/graphs/g/discover");
    // Its end is taken: the same graph opened again from the list stays on its page.
    state.replace.mockClear();
    await act(async () => root.unmount());
    root = createRoot(document.body.appendChild(document.createElement("div")));
    await render();
    expect(state.replace).not.toHaveBeenCalled();
  });

  it("opens Discover for a run it watched to its end", async () => {
    state.status = "running";
    await render();
    expect(state.replace).not.toHaveBeenCalled();
    state.status = "completed";
    await render();
    expect(state.replace).toHaveBeenCalledWith("/graphs/g/discover");
  });

  it("stays for a graph opened completed that this tab did not run", async () => {
    state.status = "completed";
    await render();
    expect(state.replace).not.toHaveBeenCalled();
  });

  it("stays for a run of this tab that failed, and leaves nothing for a later visit", async () => {
    state.ran.add("g");
    state.status = "failed";
    await render();
    expect(state.replace).not.toHaveBeenCalled();
    expect(state.ran.has("g")).toBe(false);
  });
});
