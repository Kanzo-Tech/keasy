import { type CompletionSource, snippet } from "@codemirror/autocomplete";
import { EditorState, type Extension } from "@codemirror/state";
import type { SourceFile } from "./sources";

/**
 * `@` in the program offers every file the connections hold. Typed on its own it writes the file's
 * whole line; typed inside a string, only its reference. A vocabulary's line is a type import,
 * `type { Shape } := io.shex("@conn/shop.shex")`: its shapes are imported by name and no reader
 * binds it as rows (grammar.bnf, *Type import*), so the names are a snippet's field to type over —
 * fossil lists the ones the document declares when one is wrong. It sits beside fossil's own completions,
 * through the same `languageData` door, so the editor merges the two.
 */
export function fileCompletions(files: () => Promise<readonly SourceFile[]>): Extension {
  const source: CompletionSource = async (context) => {
    const typed = context.matchBefore(/@[^\s"]*/);
    if (!typed) return null;
    const inString = context.state.sliceDoc(typed.from - 1, typed.from) === '"';
    const found = await files();
    return {
      from: typed.from,
      validFor: /^@[^\s"]*$/,
      options: found.map((f) => ({
        label: f.reference,
        detail: f.vocabulary ? "types" : `io.${f.reader}`,
        type: "file",
        apply: inString ? f.reference : f.vocabulary ? snippet(`type { \${Shape} } := io.${f.reader}("${f.reference}")`) : f.line,
      })),
    };
  };
  return EditorState.languageData.of(() => [{ autocomplete: source }]);
}
