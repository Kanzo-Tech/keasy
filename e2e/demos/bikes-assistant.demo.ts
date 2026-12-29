import { readFileSync } from "node:fs";
import { expect } from "@playwright/test";

import { scriptModel } from "../support/model";
import { demo } from "./record";

/** The example's button in the Assistant's dock, and the request it sends with the files. */
const EXAMPLE = "New York by bike";
const ABOUT = "New York's bike share stations, the trips between them and the year each station opened";

/** The program the double writes: the example's own, as the dev stack seeds it. */
const PROGRAM = readFileSync(new URL("../../infra/dev/examples/bikeshare/mapping.fossil", import.meta.url), "utf8");

/** How fast the double answers: a beat before the first word, then a short one a word. */
const PACE = { wait: 1_200, perWord: 25 };

/**
 * The graph's name, set before Build: unnamed, it is named for its first source, and a graph a take
 * or a reader built before already writes to that folder. Read when the take names it, to the second.
 */
const name = () => `New York by bike, ${new Date().toTimeString().slice(0, 8)}`;

/**
 * New graph from an example: New York's bike share started in one click — its two CSV files and its
 * shape document picked, its request sent — the Assistant writing the program, fossil checking it,
 * the program arriving in the editor as a diff to keep, and the graph built from the header and
 * opened in Discover.
 *
 * The model is a double (`support/model.ts`), as the e2e suite's is: it writes the example's own
 * program with the Assistant's `write` tool, and fossil checks it as it would any model's.
 * Everything else is the stack's: the files are listed from the store, the program is checked by
 * fossil, and the build is a run on the page's engine.
 */
demo("bikes-assistant", "New graph from an example: the Assistant writes New York's bike share program, built from the header", {
  subtitles: "top",
  async arrange({ page }) {
    await page.goto("/graphs");
    await scriptModel(page, {
      turns: [
        { once: true, reply: { tool: "write", input: { program: PROGRAM } } },
        { once: true, reply: { text: "I mapped each station with its place, the year it opened and its month's figures, and the rides between stations." } },
      ],
      pace: PACE,
    });
    await page.goto("/graphs/new");
    await expect(page.getByRole("button", { name: EXAMPLE })).toBeVisible();
    return { page };
  },

  steps: ({ page }) => [
    {
      subtitle: "Start from New York's bike share",
      action: () => page.getByRole("button", { name: EXAMPLE }).click(),
      check: () => expect(page.getByText(ABOUT)).toBeVisible({ timeout: 30_000 }),
    },
    {
      subtitle: "The Assistant writes the program, and fossil checks it",
      check: () => expect(page.getByText("Checked by fossil")).toBeVisible({ timeout: 60_000 }),
      poster: true,
    },
    {
      subtitle: "Name it and build: 2,393 stations and their rides",
      async action() {
        await page.locator('[data-scope="editable"][data-part="preview"]').first().click();
        const field = page.getByRole("textbox", { name: "Name" });
        await field.fill(name());
        await field.press("Enter");
        await page.getByRole("button", { name: "Build graph", exact: true }).click();
      },
      check: () => expect(page).toHaveURL(/\/graphs\/[^/]+/, { timeout: 180_000 }),
    },
  ],
});
