// @vitest-environment happy-dom
import { CompletionContext, type Completion } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { describe, expect, it } from "vitest";
import { fileCompletions } from "./file-completions";
import type { SourceFile } from "./sources";

const file = (name: string, reader: string, vocabulary: boolean): SourceFile => ({
  id: `data:${name}`,
  name,
  kind: "file",
  reader,
  line: `${name.split(".")[0]} := io.${reader}("@data/${name}")`,
  reference: `@data/${name}`,
  size: 1,
  vocabulary,
});

/** What choosing `label` after `@` writes into an empty program. */
async function chosen(label: string): Promise<string> {
  const files = [file("people.csv", "csv", false), file("shop.shex", "shex", true)];
  const state = EditorState.create({ doc: "@", extensions: [fileCompletions(() => Promise.resolve(files))] });
  const [source] = state.languageDataAt<(c: CompletionContext) => Promise<{ options: Completion[]; from: number }>>("autocomplete", 1);
  const result = await source(new CompletionContext(state, 1, true));
  const option = result.options.find((o) => o.label === label)!;
  const view = new EditorView({ state });
  if (typeof option.apply === "string") view.dispatch({ changes: { from: result.from, to: 1, insert: option.apply } });
  else option.apply!(view, option, result.from, 1);
  return view.state.doc.toString();
}

describe("@ in the program", () => {
  it("writes a data file's line, which binds it as rows", async () => {
    expect(await chosen("@data/people.csv")).toBe('people := io.csv("@data/people.csv")');
  });

  it("writes a vocabulary as a type import, its shapes by name, never a binding of rows", async () => {
    expect(await chosen("@data/shop.shex")).toBe('type { Shape } := io.shex("@data/shop.shex")');
  });
});
