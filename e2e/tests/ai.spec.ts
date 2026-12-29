import { readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";
import type { HarnessEnvironment } from "@kanzo-tech/testing";

import { api } from "../support/stack/api";
import { AskPanel, DiscoverPage } from "../support/app";
import { test } from "../support/fixtures";
import { promptsOf, scriptModel } from "../support/model";
import { expectModelProblem, expectProblem } from "../support/stack/problem";

/**
 * The model runs in the page, on WebGPU (`web/src/lib/ai.ts`). Scenario 11 forces a browser without
 * it — `navigator.gpu` gone before the page loads, so `localModel` refuses before anything is
 * downloaded. The rest put a model double in the page (`support/model.ts`), which answers, fails or
 * goes silent as each scenario scripts, because CI's Chromium has no WebGPU to run the real one on.
 */
const withoutWebGPU = (page: Page) =>
  page.addInitScript(() => Object.defineProperty(Navigator.prototype, "gpu", { configurable: true, get: () => undefined }));

/** The graph's Ask panel, docked from the URL. */
const askPanel = async (page: Page, env: HarnessEnvironment, graphId: string) =>
  (await DiscoverPage.open(page, env, graphId, { panel: "ask" })).ask();

/** A call that holds `words`: every call of a turn does, since each carries the conversation. */
const question = (words: string) => words;

/** `show`'s reading of a count of Person: what the agent's chart is drawn from. */
const COUNT_PEOPLE = { reading: "count people", answer: "number", measure: { agg: "count", of: "Person" }, group: null, show: null, filters: [], top: null };

/**
 * The agent's turn for `words`, as a model answers it: `show` with `reading` once, then the reply
 * placing its chart. Every call of the turn holds `words`, so the first is spent and the second answers.
 */
const charted = (words: string, reading: object = COUNT_PEOPLE) => [
  { when: question(words), once: true, reply: { tool: "show", input: reading } },
  { when: question(words), reply: { text: "[[chart-1]]" } },
];

/** The rows of the people fixture: what a count of Person reads. */
const PEOPLE = readFileSync(new URL("../fixtures/data/people.csv", import.meta.url), "utf8").trim().split("\n").length - 1;

test("11 a browser without WebGPU fails the answer in Ask as llm/unavailable", async ({ page, env, builtGraph }) => {
  await withoutWebGPU(page);
  await (await askPanel(page, env, builtGraph)).send("How many people are there?");
  // Said at once, by its code, rather than a load that never finishes.
  await expectProblem(page, "llm/unavailable", { within: 15_000 });
});

test("12 the shards of the model cannot be downloaded: Ask says so, not an empty answer", async ({ page, env, builtGraph }) => {
  // WebLLM's words for a shard the origin does not serve; a call after a failed load fails the same way.
  const fail = "Cannot fetch http://acme.localhost:3000/models/Qwen3-4B-q4f16_1-MLC/resolve/a5c9fab/params_shard_0.bin";
  await scriptModel(page, { load: { fail }, turns: [{ when: question("How many people are there?"), reply: { fail } }] });
  const panel = await askPanel(page, env, builtGraph);
  // The load began as the graph opened, and its failure is the panel's badge before anything is asked.
  await expectModelProblem(page, "llm/failed", { within: 15_000 });
  await panel.send("How many people are there?");
  await expect(page.locator('[data-slot="chat-error"] [data-code="llm/failed"]')).toBeVisible({ timeout: 15_000 });
});

test("13 a model that stops writing mid-answer can be stopped, and the next question is answered", async ({ page, env, builtGraph }) => {
  const words = "How many people are there?";
  await scriptModel(page, {
    turns: [
      { when: question(words), reply: { hang: true }, once: true },
      ...charted(words),
    ],
  });
  const panel = await askPanel(page, env, builtGraph);
  await panel.send(words);
  // Nothing bounds a model in the page but the person: the answer waits until they stop it.
  const stop = page.getByRole("complementary", { name: "Ask panel" }).getByRole("button", { name: "Stop" });
  await expect(stop).toBeVisible({ timeout: 15_000 });
  // Stop shows as the answer begins, before the page has asked the model; a stop then is a stop too,
  // but it leaves the hanging turn unspent, and the next question would hang instead. Stop once the
  // model is writing, which is the case this test is about.
  await expect.poll(async () => (await promptsOf(page)).some((prompt) => prompt.includes(question(words))), { timeout: 15_000 }).toBe(true);
  await stop.click();
  await expect(stop).toBeHidden();
  const answers = await panel.composer();
  await answers.ask(words);
  expect(await answers.rows()).toEqual([{ Count: String(PEOPLE) }]);
});

test("14 a model that fails mid-answer fails the answer in Ask as llm/failed, not as a short answer", async ({ page, env, builtGraph }) => {
  // Half a sentence, then the engine fails: what was written is not taken for the answer.
  const words = "How many people are there?";
  await scriptModel(page, {
    turns: [{ when: question(words), reply: { after: "There are", fail: "The GPU device was lost" } }],
  });
  await (await askPanel(page, env, builtGraph)).send(words);
  await expect(page.locator('[data-slot="chat-error"] [data-code="llm/failed"]')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('[data-slot="answer-card"]')).toHaveCount(0);
});

test("16 a chart the graph does not admit is refused to the model, which reads why, and draws no card", async ({ page, env, builtGraph }) => {
  // A list that names nothing to list: `show` refuses it before anything runs, in its own words,
  // and the model answers in words instead.
  const words = "Which people are there?";
  const reading = { ...COUNT_PEOPLE, reading: "list people", answer: "list" };
  await scriptModel(page, {
    turns: [
      { when: question(words), once: true, reply: { tool: "show", input: reading } },
      { when: question(words), reply: { text: "I could not chart that over this data." } },
    ],
  });
  await (await askPanel(page, env, builtGraph)).send(words);
  await expect(page.getByText("I could not chart that over this data.")).toBeVisible({ timeout: 15_000 });
  // No card: nothing was read on the engine.
  await expect(page.locator('[data-slot="answer-card"]')).toHaveCount(0);
  const asked = (await promptsOf(page)).filter((prompt) => prompt.includes(question(words)));
  expect(asked.length).toBeGreaterThan(1);
  expect(asked[1]).toMatch(/a list says the property it shows/);
});

test("the assistant on a browser without WebGPU says so as llm/unavailable, not as no suggestions", async ({ page }) => {
  await withoutWebGPU(page);
  // New graph is the Assistant's, and it writes the program in the editor beside it.
  await page.goto("/graphs/new");
  await page.getByRole("button", { name: "write the program yourself" }).click();
  await expect(page.getByRole("button", { name: "Build graph", exact: true })).toBeVisible();
  await expectModelProblem(page, "llm/unavailable", { within: 20_000 });
});

test("an answer added to the dashboard is saved as a tile of its relation", async ({ page, env, builtGraph }) => {
  const words = "How many people are there?";
  await scriptModel(page, { turns: charted(words) });
  const saved = async () => JSON.stringify((await api(page).GET("/v1/graphs/{id}/dashboard", { params: { path: { id: builtGraph } } })).data);
  const before = await saved();
  const answers = await (await askPanel(page, env, builtGraph)).composer();
  await answers.ask(words);
  // The figure is proven from the engine's result, against the fixture it was read from.
  expect(await answers.rows()).toEqual([{ Count: String(PEOPLE) }]);
  // Resolves on the card's own *Open on the dashboard*, read from the dashboards the page handed back.
  await answers.addToDashboard();
  // Written at once, not after the editor's pause: an addition is a decision, not typing.
  await expect.poll(saved, { timeout: 10_000 }).not.toBe(before);
  expect(await saved()).toContain('"kind":"stat"');
});

test("the assistant's question reaches Ask once: asked as Discover opens, not again on a refresh", async ({ page, env, builtGraph }) => {
  const words = "How many people are there?";
  await scriptModel(page, { turns: charted(words) });
  // What the assistant's last turn links to: Ask docked, the person's question handed over.
  await page.goto(`/graphs/${builtGraph}/discover?panel=ask&q=${encodeURIComponent(words)}`);
  const ask = await env.getHarness(AskPanel);
  await ask.warmUp();
  const answers = await ask.composer();
  expect(await answers.rows()).toEqual([{ Count: String(PEOPLE) }]);
  await expect.poll(() => new URL(page.url()).searchParams.get("q")).toBeNull();
  // One turn: `show`, then the reply that places the chart.
  expect((await promptsOf(page)).filter((prompt) => prompt.includes(question(words)))).toHaveLength(2);

  // The question left the URL as it was sent: the page opened again asks nothing.
  await page.reload();
  await (await env.getHarness(AskPanel)).warmUp();
  expect((await promptsOf(page)).filter((prompt) => prompt.includes(question(words)))).toHaveLength(0);
});
