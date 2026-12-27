import { expect, type Page } from "@playwright/test";

import { scriptModel } from "../support/model";
import { demo } from "./record";

/** The example's button on the Assistant's start, and what it sends with the files. */
const EXAMPLE = "New York by bike";
const ABOUT = "New York's bike share stations, the trips between them and the year each station opened";

/** How fast the double answers: a beat before the first word, then a short one a word. */
const PACE = { wait: 1_200, perWord: 25 };

/**
 * The graph's name, set before Build: unnamed, it is named for its connection, and a graph a take or
 * a reader built before already writes to that folder. A time makes each take's its own.
 */
const NAME = `New York by bike, ${new Date().toTimeString().slice(0, 5)}`;

/** The Assistant's plan in the conversation, which asks before it builds. */
const plan = (page: Page) => page.locator("[data-plan]");

/**
 * New graph from an example: New York's bike share started in one click — its two CSV files and its
 * shape document — the program written in the editor while the Assistant docks beside it, what it
 * assumed said where it can be changed, the plan approved in the conversation (**Build**), and the
 * graph opened in Discover.
 *
 * The model is a double (`support/model.ts`), as the e2e suite's is, and nothing here asks it: the
 * program is written from fossil's profile, so its names are the columns' (`year_opened`, `lon`,
 * `end_station`) and not the shape's: what the product writes without a model, and nothing on camera
 * names a field. Everything else is the stack's:
 * the profile is fossil's over the files in the store, the program is checked by fossil, and the build
 * is a run on the page's engine.
 *
 * Written against `web/…/graphs/new/` (`assistant-chat.tsx`'s `ExampleStarts`, `assistant/turns.tsx`)
 * without a browser to run it in: the selectors below are read from those components, not observed.
 */
demo("bikes-assistant", "New graph from an example: New York's bike share to a program in the editor, built on approval", {
  // The composer is in the middle of the start, and at the bottom of the dock.
  subtitles: "top",
  async arrange({ page }) {
    // The double goes on the next load.
    await page.goto("/graphs");
    // At a model's pace, so each turn arrives on camera rather than all at once.
    await scriptModel(page, { turns: [], pace: PACE });
    await page.goto("/graphs/new");
    await expect(page.getByRole("button", { name: EXAMPLE })).toBeVisible();
    return { page };
  },

  steps: ({ page }) => [
    {
      subtitle: "Start from New York's bike share",
      action: () => page.getByRole("button", { name: EXAMPLE }).click(),
      // The first message is the example's files and what they are about.
      check: () => expect(page.locator("[data-reply]").first()).toContainText(ABOUT, { timeout: 30_000 }),
    },
    {
      subtitle: "The program is written in the editor, beside the conversation",
      check: () => expect(plan(page)).toBeVisible({ timeout: 60_000 }),
      poster: true,
    },
    {
      subtitle: "What it assumed is said, and can be changed",
      check: () => expect(page.locator("[data-assumption]").first()).toBeVisible(),
    },
    {
      subtitle: "Name it and build: 2,393 stations and their rides",
      async action() {
        // The header's name is an Ark Editable: its preview opens the field.
        await page.locator('[data-scope="editable"][data-part="preview"]').first().click();
        const name = page.getByRole("textbox", { name: "Name" });
        await name.fill(NAME);
        await name.press("Enter");
        await plan(page).getByRole("button", { name: "Build", exact: true }).click();
      },
      // The graph exists, and the page goes on to its summary while it runs.
      check: () => expect(page).toHaveURL(/\/graphs\/[^/]+$/, { timeout: 60_000 }),
    },
    {
      subtitle: "Explore it",
      action: () => page.getByRole("button", { name: "Explore", exact: true }).click({ timeout: 120_000 }),
      check: () => expect(page).toHaveURL(/\/graphs\/[^/]+\/discover/),
    },
  ],
});
