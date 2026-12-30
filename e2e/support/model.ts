import type { Page } from "@playwright/test";
import { type HarnessEnvironment, type ModelScript, type ModelTurn, playwright } from "@kanzo-tech/testing";

/**
 * **The workspace's model, scripted.** keasy asks the model an admin connected, every call through
 * the server's relay (`web/src/lib/ai.ts`). A scenario that needs an answer connects a model for its
 * page — `/v1/ai/connections` answered with one — and answers the relay's URL with `@kanzo-tech/testing`'s
 * OpenAI-compatible double, which records every prompt. keasy's own code never knows.
 */

/** The relay's chat completions, which the double answers in the server's place. */
const RELAY = "**/v1/ai/chat/completions";

/** The model the scenario's workspace has connected, as `/v1/ai/connections` says it. */
const CONNECTED = {
  connections: [
    {
      id: "e2e",
      name: "Scripted",
      base_url: "https://model.test/v1",
      has_key: true,
      models: ["scripted"],
      local: false,
      to: "model.test",
      updated_at: "2026-12-29T00:00:00Z",
      updated_by: { id: "e2e", name: "e2e" },
    },
  ],
  rows: 100,
};

/**
 * Ask's offers, which its panel asks for as soon as it opens: none, so no pill and no failure stand
 * beside what a scenario asserts. A scenario's own turn for them comes first.
 */
const NO_OFFERS: ModelTurn = { when: "different from one another", reply: { text: JSON.stringify({ elements: [] }) } };

/** The environment that scripted each page's model: what reads back what the model was asked. */
const scripted = new WeakMap<Page, HarnessEnvironment>();

/** Connects a model for every page this one loads from now on, answered from `script`. */
export async function scriptModel(page: Page, script: ModelScript): Promise<void> {
  await page.route("**/v1/ai/connections", (route) => (route.request().method() === "GET" ? route.fulfill({ json: CONNECTED }) : route.continue()));
  scripted.set(page, await playwright(page, { models: { [RELAY]: { ...script, turns: [...script.turns, NO_OFFERS] } } }));
}

/** Every prompt the model was asked, in order; none on a page whose model was not scripted. */
export async function promptsOf(page: Page): Promise<string[]> {
  return (await scripted.get(page)?.prompts(RELAY)) ?? [];
}
