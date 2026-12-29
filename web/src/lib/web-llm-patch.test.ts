import { WebLLMLanguageModel } from "@browser-ai/web-llm";
import { describe, expect, it } from "vitest";

/**
 * `patches/@browser-ai__web-llm@3.0.4.patch`, held. `@browser-ai/web-llm` reads a tool call out of
 * the model's text, between fences (```` ```tool_call ```` … ```` ``` ````, `<tool_call>` …
 * `</tool_call>`). Inside one, when the text so far ends in part of the closing fence — the model's
 * tokens split it, `` `` `` then `` ` `` — its stream loop finds nothing safe to pass on and goes
 * round again without waiting for the next token: the page's thread spins at 100 % and the tab
 * stops answering, seen with Qwen3 writing a program in New graph. The patch leaves the loop when a
 * turn of it made no progress, as the same loop already does outside a fence.
 *
 * Unpatched, this file does not fail: it never returns, because the loop holds the thread the test's
 * own timeout would fire on, and the run is stopped by CI's.
 *
 * What would reverse it: a release of `@browser-ai/web-llm` past 3.0.4 that passes this test
 * unpatched — then the patch and its `patchedDependencies` line go.
 */
const model = (pieces: readonly string[]) => {
  const m = new WebLLMLanguageModel("qwen");
  const chunks = async function* () {
    for (const content of pieces) yield { choices: [{ delta: { content } }] };
    yield { choices: [{ delta: {}, finish_reason: "stop" }], usage: {} };
  };
  Object.assign(m, { getEngine: async () => ({ chat: { completions: { create: async () => chunks() } } }) });
  return m;
};

const write = { type: "function" as const, name: "write", inputSchema: { type: "object" as const, properties: { program: { type: "string" as const } } } };
const CALL = '{"name":"write","arguments":{"program":"x"}}';

const calls = async (pieces: readonly string[]) => {
  const { stream } = await model(pieces).doStream({ prompt: [{ role: "user", content: [{ type: "text", text: "go" }] }], tools: [write] });
  const out: string[] = [];
  for await (const part of stream as unknown as AsyncIterable<{ type: string; toolName?: string }>) if (part.type === "tool-call") out.push(part.toolName!);
  return out;
};

describe("a tool call whose closing fence arrives split", () => {
  it("is read, between backticks", async () => {
    expect(await calls(["```tool_call\n", `${CALL}\n`, "``", "`"])).toEqual(["write"]);
  }, 5_000);

  it("is read, between tags", async () => {
    expect(await calls(["<tool_call>", CALL, "</tool", "_call>"])).toEqual(["write"]);
  }, 5_000);
});
