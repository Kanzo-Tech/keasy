// @vitest-environment happy-dom
import { act, createElement, Fragment, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { SourceBranch, SourceFile, SourceNode } from "../sources";
import { AddFiles, SourceBar, withVocabularies, without } from "./source-bar";

// ⌘K is the shell's; here its page is drawn where it is mounted, as if it were the one showing.
const palette = vi.hoisted(() => ({ openPalette: vi.fn(), closePalette: vi.fn() }));
vi.mock("@/components/command-palette", () => ({
  ...palette,
  PalettePage: ({ children }: { children: ReactNode }) => children,
  PaletteInput: () => null,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const connection = { name: "nobel", url: "s3://lake/nobel/", direction: "source", uploads: false } as const;
const file = (path: string, size: number): SourceFile => ({
  id: `nobel:${path}`,
  name: path.split("/").pop()!,
  kind: "file",
  reader: "csv",
  line: `${path} := io.csv("@nobel/${path}")`,
  reference: `@nobel/${path}`,
  size,
  vocabulary: false,
});
const prizes: SourceBranch = { id: "nobel/prizes/", name: "prizes/", kind: "folder", connection, under: "prizes/" };
const laureates = file("laureates.csv", 120_000);
const awards = file("awards.csv", 4_000);
const nested = file("prizes/peace.csv", 900);
const shapes: SourceFile = { ...file("shapes.shex", 300), reader: "shex", vocabulary: true };

/** The listing of each branch: the connection's files and one folder, without opening it. */
const list = vi.fn(async (node: SourceBranch): Promise<SourceNode[]> => (node.under === "" ? [prizes, laureates, awards, shapes] : [nested]));

const mounted: ReturnType<typeof createRoot>[] = [];
afterEach(() => {
  for (const root of mounted.splice(0)) act(() => root.unmount());
  document.body.innerHTML = "";
});

function mount(selected: string[], onPick = vi.fn(), onDrop = vi.fn(), vocabularies: string[] = []) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  act(() =>
    root.render(
      createElement(
        QueryClientProvider,
        { client: new QueryClient() },
        createElement(
          Fragment,
          null,
          createElement(AddFiles, { connections: [connection], list, selected: new Set(selected), onPick }),
          createElement(SourceBar, {
            picked: selected.map((id) => ({ ...file(id.slice("nobel:".length), 1), vocabulary: vocabularies.includes(id) })),
            onDrop,
          }),
        ),
      ),
    ),
  );
  mounted.push(root);
  return { host, onPick, onDrop };
}

const settle = () => act(async () => {});
const option = (text: string) => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((i) => i.textContent?.includes(text))!;

describe("Add from a connection first above the field, then each picked file as an attachment", () => {
  it("draws each picked file as an attachment; past three, the rest of a connection is one", () => {
    expect(mount([]).host.querySelectorAll('[data-slot="attachment"]')).toHaveLength(0);
    const ids = ["a.csv", "b.csv", "c.csv", "d.csv", "e.csv"].map((p) => `nobel:${p}`);
    const { host, onDrop } = mount(ids);
    const cards = [...host.querySelectorAll('[data-slot="attachment"]')];
    expect(cards.map((c) => c.textContent)).toEqual(["a.csv", "b.csv", "c.csv", "+2 more files · nobel"]);
    act(() => host.querySelector<HTMLElement>('[aria-label="Remove a.csv"]')!.click());
    expect(onDrop).toHaveBeenCalledWith(["nobel:a.csv"]);
    act(() => host.querySelector<HTMLElement>('[aria-label="Remove +2 more files · nobel"]')!.click());
    expect(onDrop).toHaveBeenLastCalledWith(["nobel:d.csv", "nobel:e.csv"]);
  });

  it("is a page of ⌘K with every file of every connection, every folder's included, checked when picked", async () => {
    const { host, onPick } = mount(["nobel:awards.csv"]);
    await act(async () => [...host.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Add from a connection")!.click());
    expect(palette.openPalette).toHaveBeenCalledWith("add-from-a-connection");
    await settle();
    const files = [...document.querySelectorAll('[role="option"]')];
    expect(files.map((i) => i.textContent)).toEqual([
      expect.stringContaining("prizes/peace.csv"),
      expect.stringContaining("laureates.csv"),
      expect.stringContaining("awards.csv"),
      expect.stringContaining("shapes.shex"),
    ]);
    expect(document.querySelectorAll('[aria-label="Added"]')).toHaveLength(1);
    // A press picks the row pressed and only it: the vocabulary joins as the page closes.
    await act(async () => option("laureates.csv").click());
    expect(onPick).toHaveBeenCalledWith([laureates], true);
    // The row pressed is the active one, so the next Enter is about it.
    expect(option("laureates.csv").hasAttribute("data-highlighted")).toBe(true);
    await act(async () => option("awards.csv").click());
    expect(onPick).toHaveBeenLastCalledWith([awards], false);
    expect(document.body.textContent).toContain("Done · 1");
  });

  it("with no file in any connection, is the field alone, saying so: no list and no foot", async () => {
    list.mockResolvedValueOnce([]);
    const { host } = mount([]);
    await act(async () => [...host.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Add from a connection")!.click());
    await settle();
    // The field is ⌘K's, drawn by the shell: its placeholder says there are none.
    expect(document.body.textContent).not.toContain("No results found.");
    expect(document.body.textContent).not.toContain("Done");
  });

  it("draws a connection's vocabulary as an attachment of its own, which drops it alone", () => {
    const { host, onDrop } = mount(["nobel:laureates.csv", "nobel:shapes.shex"], vi.fn(), vi.fn(), ["nobel:shapes.shex"]);
    const cards = [...host.querySelectorAll('[data-slot="attachment"]')];
    expect(cards.map((c) => [c.textContent, c.hasAttribute("data-vocabulary")])).toEqual([
      ["shapes.shex", true],
      ["laureates.csv", false],
    ]);
    act(() => host.querySelector<HTMLElement>('[aria-label="Remove shapes.shex"]')!.click());
    expect(onDrop).toHaveBeenCalledWith(["nobel:shapes.shex"]);
  });

  it("brings a connection's vocabulary beside its data, unless one is picked or the person took it off", () => {
    const picked = (...fs: SourceFile[]) => new Map(fs.map((f) => [f.id, f] as const));
    const every = [laureates, awards, shapes];
    expect([...withVocabularies(picked(laureates), every, new Set()).keys()]).toEqual([laureates.id, shapes.id]);
    expect([...withVocabularies(picked(shapes), every, new Set()).keys()]).toEqual([shapes.id]);
    expect([...withVocabularies(picked(laureates), every, new Set([shapes.id])).keys()]).toEqual([laureates.id]);
    const other: SourceFile = { ...shapes, id: "nobel:other.shex", reference: "@nobel/other.shex" };
    expect([...withVocabularies(picked(laureates, other), [...every, other], new Set()).keys()]).toEqual([laureates.id, other.id]);
    // Its data gone, the vocabulary goes with it; while some is left, it stays.
    expect([...without(picked(laureates, awards, shapes), [laureates.id]).keys()]).toEqual([awards.id, shapes.id]);
    expect([...without(picked(laureates, shapes), [laureates.id]).keys()]).toEqual([]);
  });
});
