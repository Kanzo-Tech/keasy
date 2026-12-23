// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { scriptOnly } from "@/lib/fossil/program";
import type { SourceFile } from "../sources";
import { AssistantStart, AssistantThread } from "./assistant-chat";
import { converse, NO_REPLIES, type Replies } from "./conversation";
import type { BuildProgress, DecisionItem } from "./model";
import type { AssistantSession } from "./session";
import type { Assistant } from "./use-assistant";

// Next's `Link` does not load outside Next (`next/link` resolves only under its bundler); the
// hand-off is an anchor to the same `href` either way.
vi.mock("@kanzo-tech/navigation/next", () => ({
  Link: (props: Record<string, unknown>) => createElement("a", props),
  useRouter: () => ({ push: vi.fn() }),
}));
// ⌘K is the shell's: a page of it opens there, not here.
const palette = vi.hoisted(() => ({ openPalette: vi.fn() }));
vi.mock("@/components/command-palette", () => ({
  openPalette: palette.openPalette,
  closePalette: vi.fn(),
  PalettePage: () => null,
  PaletteInput: () => null,
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const award: DecisionItem = {
  decision: {
    id: "award-key",
    question: "When two people share a Nobel, do you count one award or two?",
    options: [
      { id: "two", label: "Two, one per person" },
      { id: "one", label: "One, shared" },
    ],
  },
  assumed: "two",
  chosen: null,
};

const nobel = {
  name: "nobel",
  url: "s3://lake/nobel/",
  direction: "source",
  uploads: false,
} as const;
const file = (name: string, size: number): SourceFile => ({
  id: `nobel:${name}`,
  name,
  kind: "file",
  reader: "csv",
  line: `${name.replace(".csv", "")} := io.csv("@nobel/${name}")`,
  reference: `@nobel/${name}`,
  size,
  vocabulary: false,
});

const base: Assistant = {
  connections: [nobel],
  list: async () => [file("laureates.csv", 120_000), file("awards.csv", 4_000)],
  selected: new Set(),
  vocabularies: new Set(),
  reading: null,
  problems: [],
  understanding: {
    things: [
      {
        id: "laureates",
        name: "Laureates",
        count: 1018,
        holds: ["name", "gender"],
      },
    ],
    relations: [],
  },
  decisions: null,
  failures: [],
  files: [],
  mapped: null,
  writing: false,
  pick: () => {},
  drop: () => {},
  choose: () => {},
};

/** A session as the screen holds one: the conversation derived from what the hook answered. */
function sessionOf(
  assistant: Partial<Assistant>,
  replies: Replies = NO_REPLIES,
  build: BuildProgress | null = null,
  more: Partial<AssistantSession> = {},
): AssistantSession {
  const a = { ...base, ...assistant };
  return {
    assistant: a,
    replies,
    conversation: converse({ ...a, program: a.mapped, build }, replies),
    send: vi.fn(),
    choose: vi.fn(),
    keep: vi.fn(async () => "c1"),
    ...more,
  };
}

const mounted: ReturnType<typeof createRoot>[] = [];
afterEach(() => {
  for (const root of mounted.splice(0)) act(() => root.unmount());
  document.body.innerHTML = "";
});

function mount(element: ReturnType<typeof createElement>) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  act(() => root.render(element));
  mounted.push(root);
  return {
    host,
    render: (next: ReturnType<typeof createElement>) =>
      act(() => root.render(next)),
  };
}

type ThreadProps = Parameters<typeof AssistantThread>[0];
const thread = (props: Partial<ThreadProps> & { session: AssistantSession }) =>
  createElement(AssistantThread, {
    build: null,
    declined: false,
    destination: "@out/nobel/",
    closed: false,
    onBuild: () => {},
    onDecline: () => {},
    ...props,
  });

const button = (host: HTMLElement, text: string) =>
  [...host.querySelectorAll("button")].find(
    (b) =>
      b.textContent?.trim() === text || b.getAttribute("aria-label") === text,
  );
const send = (host: HTMLElement) =>
  host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
const sent: Replies = { about: "Nobel prizes" };
const picked = {
  selected: new Set(["nobel:laureates.csv", "nobel:awards.csv"]),
  files: [
    { connection: "nobel", path: "laureates.csv" },
    { connection: "nobel", path: "awards.csv" },
  ],
};

describe("New graph, before anything is written", () => {
  it("asks what to explore, and sends nothing until a source is picked", () => {
    const { host } = mount(
      createElement(AssistantStart, {
        session: sessionOf({}),
        onWrite: () => {},
      }),
    );
    expect(host.querySelector("[data-start]")?.textContent).toContain(
      "What would you like to explore?",
    );
    expect(send(host).disabled).toBe(true);
    expect(host.querySelector("[data-file-card]")).toBeNull();
  });

  it("adds files from a connection through its page of ⌘K", async () => {
    const { host } = mount(
      createElement(AssistantStart, {
        session: sessionOf({}),
        onWrite: () => {},
      }),
    );
    await act(async () => button(host, "Add from a connection")!.click());
    expect(palette.openPalette).toHaveBeenCalledWith("add-from-a-connection");
  });

  it("sends the files and what they are about together", async () => {
    const session = sessionOf(picked);
    const { host } = mount(
      createElement(AssistantStart, { session, onWrite: () => {} }),
    );
    expect(
      [...host.querySelectorAll("[data-file-card]")].map((c) => c.textContent),
    ).toEqual(["laureates.csv", "awards.csv"]);
    const field = host.querySelector("textarea")!;
    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )!.set!.call(field, "Nobel prizes");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => send(host).click());
    expect(session.send).toHaveBeenCalledWith("Nobel prizes");
  });

  it("offers the two other ways in: writing the program, and importing RDF as it is", async () => {
    const onWrite = vi.fn();
    const { host } = mount(
      createElement(AssistantStart, { session: sessionOf({}), onWrite }),
    );
    await act(async () => button(host, "write the program yourself")!.click());
    expect(onWrite).toHaveBeenCalledOnce();
    expect(
      host.querySelector('a[href="/graphs/new/import"]')?.textContent,
    ).toBe("import RDF files as they are");
  });
});

describe("the Assistant beside the editor", () => {
  it("waits for the files with its composer, when the program is written by hand", () => {
    const { host } = mount(thread({ session: sessionOf({}) }));
    expect(host.querySelector("[data-empty]")?.textContent).toContain(
      "Add files and I write the program for them",
    );
    expect(send(host).disabled).toBe(true);
  });

  it("says the first message as a chip above what it is about, and one line while the files are read", () => {
    const { host } = mount(
      thread({
        session: sessionOf({ ...picked, reading: { done: 0, total: 2 } }, sent),
      }),
    );
    expect(
      [...host.querySelectorAll("[data-reply]")].map((r) => r.textContent),
    ).toEqual(["@nobel · 2 filesNobel prizes"]);
    expect(host.querySelector("[data-working]")?.textContent).toBe(
      "Reading 2 files",
    );
    // No composer once it is sent: the person answers on the turns.
    expect(host.querySelector("textarea")).toBeNull();
  });

  it("says what was found and each decision as what was assumed, changed behind Change", async () => {
    const session = sessionOf({ ...picked, decisions: [award] }, sent);
    const { host } = mount(thread({ session }));
    expect(host.textContent).toContain(
      "I found Laureates, and wrote the program for them beside this.",
    );
    expect(
      host.querySelector('[data-assumption="award-key"]')?.textContent,
    ).toContain("Two, one per person");
    await act(async () => button(host, "Change")!.click());
    expect(
      host.querySelector('[data-decision="award-key"]')?.textContent,
    ).toContain("One, shared");
  });

  it("asks for approval to build once the program is written: Build, or Not now", async () => {
    const onBuild = vi.fn();
    const onDecline = vi.fn();
    const session = sessionOf(
      { ...picked, decisions: [], mapped: scriptOnly("program") },
      sent,
    );
    const { host, render } = mount(thread({ session, onBuild, onDecline }));
    const plan = host.querySelector('[data-slot="tool"]')!;
    expect(plan.getAttribute("data-state")).toBe("approval-requested");
    expect(plan.textContent).toContain("Awaiting approval");
    expect(plan.textContent).toContain("Laureates");
    expect(plan.textContent).toContain("@nobel · 2 files");
    expect(plan.textContent).toContain("@out/nobel/");
    await act(async () => button(host, "Build")!.click());
    expect(onBuild).toHaveBeenCalledOnce();
    await act(async () => button(host, "Not now")!.click());
    expect(onDecline).toHaveBeenCalledOnce();
    render(thread({ session, declined: true }));
    expect(host.querySelector('[data-slot="tool"]')?.textContent).toContain(
      "Not now",
    );
    expect(button(host, "Build")).toBeUndefined();
  });

  it("says how the build goes on the plan: building, built, or why it failed", () => {
    const session = sessionOf(
      { ...picked, decisions: [], mapped: scriptOnly("program") },
      sent,
    );
    const { host, render } = mount(
      thread({ session, build: { state: "building", graphId: "g1" } }),
    );
    expect(host.querySelector('[data-slot="tool"]')?.textContent).toContain(
      "Building",
    );
    expect(host.querySelector("[data-working]")?.textContent).toBe(
      "Building the graph from every row",
    );
    render(thread({ session, build: { state: "done", graphId: "g1" } }));
    expect(host.querySelector('[data-slot="tool"]')?.textContent).toContain(
      "Built",
    );
    render(
      thread({
        session,
        build: { state: "failed", problem: new Error("over budget") },
      }),
    );
    expect(
      host.querySelector('[data-slot="tool"]')?.getAttribute("data-state"),
    ).toBe("output-error");
  });

  it("reads a conversation a graph was built from as it was built, with the way to a new graph", () => {
    const session = sessionOf(
      { ...picked, decisions: [], mapped: scriptOnly("program") },
      sent,
    );
    const { host } = mount(thread({ session, closed: true }));
    expect(host.querySelector('[data-slot="tool"]')).toBeNull();
    expect(host.querySelector("[data-closed]")?.textContent).toContain(
      "This conversation built nobel",
    );
  });

  it("says a step that failed where the conversation stopped, with a retry", () => {
    const retry = vi.fn();
    const session = sessionOf(
      {
        ...picked,
        decisions: [],
        failures: [{ task: "mapping", problem: new Error("no"), retry }],
      },
      sent,
    );
    const { host } = mount(thread({ session }));
    expect(host.querySelector('[data-task="mapping"]')?.textContent).toBe(
      "I could not write how these files become your graph.",
    );
  });
});
