import { describe, expect, it } from "vitest";
import type { UIMessage } from "ai";
import { keptPart } from "./assistant-conversation";

type Part = UIMessage["parts"][number];
const kept = (part: unknown) => keptPart(part as Part);

describe("what of the Assistant's conversation is kept", () => {
  it("keeps what was typed and said, the files by their lines, each program fossil checked, and the change", () => {
    expect(kept({ type: "text", text: "Map the people and their orders", state: "done" })).toEqual({ type: "text", text: "Map the people and their orders" });
    expect(kept({ type: "data-files", data: { lines: ['people := io.csv("@data/people.csv")'], size: 3 } })).toEqual({
      type: "data-files",
      data: { lines: ['people := io.csv("@data/people.csv")'] },
    });
    expect(kept({ type: "data-change", data: { original: "", text: "a program", textEdits: [] } })).toEqual({ type: "data-change", data: { original: "", text: "a program" } });
    const at = { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } };
    const error = { uri: "assistant.fossil", range: at, severity: 1, code: "name/unknown-field", title: "Unknown field", message: "x", help: "y" };
    const write = { type: "tool-write", toolCallId: "c1", state: "output-available", input: { program: "p" }, output: { errors: [{ ...error, labels: [], data: {} }] }, providerExecuted: false };
    expect(kept(write)).toEqual({ type: "tool-write", toolCallId: "c1", state: "output-available", input: { program: "p" }, output: { errors: [error] } });
  });

  it("drops every part it does not name, and a named one that holds anything else", () => {
    expect(kept({ type: "reasoning", text: "thinking" })).toBeUndefined();
    expect(kept({ type: "data-sample", data: { rows: [{ name: "Marie Curie" }] } })).toBeUndefined();
    expect(kept({ type: "data-files", data: { lines: [{ row: 1 }] } })).toBeUndefined();
    expect(kept({ type: "tool-write", toolCallId: "c1", state: "input-streaming", input: { program: "p" } })).toBeUndefined();
  });
});
