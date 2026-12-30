import { readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";

import { scriptModel } from "../support/model";
import { api } from "../support/stack/api";
import { demo } from "./record";

/** The example's whole program, as the dev stack seeds it: what the second request ends at. */
const PROGRAM = readFileSync(new URL("../../infra/dev/demos/bikeshare/mapping.fossil", import.meta.url), "utf8");
/**
 * The stations alone, the program before its rides and without reading rides.csv, which is not
 * attached yet: `rideTo` is the one field shapes.shex leaves optional.
 */
const STATIONS = `${PROGRAM.slice(0, PROGRAM.indexOf("// A ride is one more mapping"))
  .split("\n")
  .filter((line) => !line.startsWith("RideRow"))
  .join("\n")
  .trimEnd()}\n`;

/**
 * The files picked by hand, under the Demos connection's bike share folder: the stations and the
 * vocabulary first, the rides with the second request. Attached at once, the rides were mapped at
 * once — shapes.shex has `rideTo` — and the second request had nothing to change (two takes with
 * Claude, 2026-12-30); attached later, the second request always adds them, and shows a file added
 * to a conversation under way.
 */
const FOLDER = "@Demos/bikeshare/";
const FIRST = ["stations.csv", "shapes.shex"] as const;
const LATER = "rides.csv";

/** The two requests, typed on camera. The first asks for the stations alone: the shape allows rides. */
const ASK = "Map only the stations for now: where each is, the year it opened and its month's figures";
const CHANGE = "Add the rides between stations, from rides.csv";

/** How fast the double answers: a beat before the first word, then a short one a word. */
const PACE = { wait: 1_200, perWord: 25 };

/**
 * `DEMO_MODEL=connected` records the workspace's own model, the one an admin connected, answering
 * the two requests as it would anyone's: a take differs from the last, and one whose first program
 * already has the rides shows no change to keep, and is taken again. Unset, the e2e suite's double
 * answers (`support/model.ts`), under its own name, *Scripted*, in the model menu: it writes the
 * stations, then the whole program, and fossil checks both as it would any model's. Never a double
 * under a real model's name: the take would present our words as that model's.
 */
const CONNECTED = process.env.DEMO_MODEL === "connected";
if (process.env.DEMO_MODEL && !CONNECTED) throw new Error(`DEMO_MODEL is connected or unset, not ${process.env.DEMO_MODEL}`);

/**
 * The graph's name, set as soon as the header stands: unnamed, a graph is named for the connection it
 * reads first, and every demo reads Demos. *New York by bike* unless a graph already writes to its
 * folder (a person's own, or a take a failure left), when the take's time tells them apart: a folder
 * held disables Build. A take deletes what it built, its output included (`record/recorder.ts`).
 */
const TITLE = "New York by bike";
async function name(page: Page): Promise<string> {
  const graphs = (await api(page).GET("/v1/graphs")).data ?? [];
  return graphs.some((g) => g.folder === "new-york-by-bike") ? `${TITLE}, ${new Date().toTimeString().slice(0, 8)}` : TITLE;
}

const assistant = (page: Page) => page.getByRole("complementary", { name: "Assistant" });

/**
 * Picks `files` under `FOLDER` from Add from a connection, by hand. Reopened, the page keeps its
 * search (rehearsal, 2026-12-30: the folder typed twice found nothing), so the folder is typed only
 * when the field does not hold it already; and a press toggles, so a file already marked is left as
 * it is, and nothing else is pressed: what the composer holds stays.
 */
async function pick(page: Page, files: readonly string[]) {
  await assistant(page).getByRole("button", { name: "Add from a connection" }).click();
  const search = page.getByRole("combobox");
  if ((await search.inputValue()) !== FOLDER) {
    await search.clear();
    await search.pressSequentially(FOLDER, { delay: 30 });
  }
  for (const file of files) {
    const option = page.getByRole("option", { name: new RegExp(file.replace(".", "\\.")) });
    // Ark's row: `data-state` is whether it is picked (`aria-selected` is the highlight).
    if ((await option.getAttribute("data-state")) !== "checked") await option.click();
    await expect(option).toHaveAttribute("data-state", "checked");
  }
  await page.getByRole("button", { name: /^Done/ }).click();
}

/** Types `words` into the composer and sends them. */
async function ask(page: Page, words: string) {
  const composer = assistant(page).getByRole("textbox");
  await composer.click();
  await composer.pressSequentially(words, { delay: 18 });
  await composer.press("Enter");
}

/**
 * New graph with the Assistant, by hand: New York's bike share stations and its vocabulary picked
 * from the Demos connection, nothing picked for the person; the stations asked for, the program
 * written and checked by fossil; the graph named; then the rides' file added and the rides asked
 * for, arriving in the editor as a chunk to keep, kept; and the graph built from the header.
 *
 * Everything but the model is the stack's: the files are listed from the store, the program is
 * checked by fossil, and the build is a run on the page's engine. The model is `DEMO_MODEL`'s.
 */
demo("bikes-assistant", "New graph with the Assistant: files picked by hand, a program fossil checks, a change kept, built", {
  // At the foot's left, over the editor's last lines: the chat holds the right, the program's head
  // and the panel's title are read at the top.
  subtitles: "bottom-left",
  async arrange({ page }) {
    if (!CONNECTED) {
      await scriptModel(page, {
        turns: [
          { once: true, reply: { tool: "write", input: { program: STATIONS } } },
          { once: true, reply: { text: "I mapped each station with its place, the year it opened and its month's figures." } },
          { once: true, reply: { tool: "write", input: { program: PROGRAM } } },
          { once: true, reply: { text: "Each station now links to the stations its rides go to." } },
        ],
        pace: PACE,
      });
    }
    await page.goto("/graphs/new");
    await expect(assistant(page).getByRole("button", { name: "Add from a connection" })).toBeVisible();
    return { page };
  },

  steps: ({ page }) => [
    {
      subtitle: "Pick the files by hand: the stations and their vocabulary",
      action: () => pick(page, FIRST),
      async check() {
        for (const file of FIRST) await expect(assistant(page).getByText(file, { exact: true })).toBeVisible();
      },
    },
    {
      subtitle: "Ask for the stations: the Assistant writes, fossil checks",
      action: () => ask(page, ASK),
      check: () => expect(assistant(page).getByText(/^Checked by fossil/)).toBeVisible({ timeout: 120_000 }),
      poster: true,
    },
    {
      subtitle: "Name it: New York by bike",
      async action() {
        // The name is an Editable: its field is there only once the name is clicked.
        await page.getByLabel("Rename", { exact: true }).click();
        const field = page.getByRole("textbox", { name: "Name", exact: true });
        await field.fill(await name(page));
        await field.press("Enter");
      },
      check: () => expect(page.locator('[data-scope="editable"][data-part="preview"]').first()).toContainText(TITLE),
    },
    {
      subtitle: "Add the rides and ask for them: a chunk to keep or undo",
      async action() {
        await pick(page, [LATER]);
        // In the composer: the first request did not carry it, so it stands nowhere else yet.
        await expect(assistant(page).getByText(LATER, { exact: true })).toBeVisible();
        await ask(page, CHANGE);
      },
      check: () => expect(page.getByRole("button", { name: "Keep" }).first()).toBeVisible({ timeout: 120_000 }),
    },
    {
      subtitle: "Keep it",
      // The rides are two chunks over the stations: the line that reads rides.csv and their mapping.
      async action() {
        const keep = page.getByRole("button", { name: "Keep" });
        while ((await keep.count()) > 0) await keep.first().click();
      },
      check: () => expect(page.getByRole("button", { name: "Keep" })).toHaveCount(0),
    },
    {
      subtitle: "Build it: 2,393 stations and their rides",
      action: () => page.getByRole("button", { name: "Build graph", exact: true }).click(),
      check: () => expect(page).toHaveURL(/\/graphs\/[0-9a-f-]{36}/, { timeout: 180_000 }),
    },
  ],
});
