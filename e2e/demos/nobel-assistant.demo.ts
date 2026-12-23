import { expect, type Page } from "@playwright/test";

import { AskPanel } from "../support/app";
import { scriptModel } from "../support/model";
import { demo } from "./record";

/** The Nobel example's connection, as the dev stack names it, and its six files. */
const CONNECTION = "Nobel laureates";
const FILES = [
  "laureates",
  "awards",
  "categories",
  "institutions",
  "affiliations",
  "countries",
];

const ABOUT = "Nobel prizes: who won them, in what, and where they worked";

/** The option fossil chooses for the one ambiguity, taken as an assumption: the build waits on nothing. */
const ONE = "Only a link: awards → institutions";

/** How fast the double answers: a beat before the first word, then a short one a word. */
const PACE = { wait: 1_200, perWord: 25 };

/** Above the composer's field: a page of ⌘K with every file of every connection. */
const add = (page: Page) =>
  page.getByRole("button", { name: "Add from a connection" });

/** The Assistant's plan in the conversation, which asks before it builds. */
const plan = (page: Page) => page.locator("[data-plan]");

/**
 * New graph with the Nobel example, described: the files added from ⌘K's *Add from a connection*, what
 * they are about sent with them, the program written in the editor while the Assistant docks beside it,
 * the one ambiguity taken as an assumption, the plan approved in the conversation (**Build**), and the
 * graph opened in Discover and asked.
 *
 * The model is a double (`support/model.ts`), as the e2e suite's is, and nothing here asks it: the names
 * and the program are written from fossil's profile. Everything else is the stack's: the profile is
 * fossil's over the files in the store, the program is checked by fossil, and the build is a run on the
 * page's engine.
 *
 * Written against `web/…/graphs/new/` (`graph-studio.tsx`, `assistant/source-bar.tsx`,
 * `assistant/turns.tsx`) without a browser to run it in: the selectors below are read from those
 * components, not observed.
 */
demo(
  "nobel-assistant",
  "New graph, described: the Nobel files to a program in the editor, built on approval, then Ask",
  {
    // The composer is in the middle of the start, and at the bottom of the dock.
    subtitles: "top",
    async arrange({ page }) {
      // The double goes on the next load.
      await page.goto("/graphs");
      // At a model's pace, so each turn arrives on camera rather than all at once.
      await scriptModel(page, { turns: [], pace: PACE });
      await page.goto("/graphs/new");
      await expect(add(page)).toBeVisible();
      return { page };
    },

    steps: ({ page }, { env }) => [
      {
        subtitle: "Add the files from a connection",
        async action() {
          await add(page).click();
          const search = page.getByPlaceholder(
            "Search the files in every connection…",
          );
          await search.fill(`@${CONNECTION}/`);
          for (const file of FILES) {
            await search.fill(`@${CONNECTION}/ ${file}`);
            await search.press("Enter");
          }
          await page
            .getByRole("button", { name: `Done · ${FILES.length}` })
            .click();
        },
        // Three cards, then the rest of the connection as one.
        check: () =>
          expect(page.locator("[data-file-card]").last()).toContainText(
            `+${FILES.length - 3} more files`,
          ),
      },
      {
        subtitle: "Say what it is about, and send",
        async action() {
          const about = page.getByRole("textbox", {
            name: "What is this data about?",
          });
          await about.pressSequentially(ABOUT, { delay: 25 });
          await about.press("Enter");
        },
        // The editor opens with the Assistant docked beside it, and the first message is the files and what they are about.
        check: () =>
          expect(page.locator("[data-reply]").first()).toContainText(ABOUT),
      },
      {
        subtitle:
          "The program is written in the editor, beside the conversation",
        check: () => expect(plan(page)).toBeVisible({ timeout: 60_000 }),
        poster: true,
      },
      {
        subtitle: "What has no single answer is assumed, and can be changed",
        check: () =>
          expect(page.locator("[data-assumption]").first()).toContainText(ONE),
      },
      {
        subtitle: "It asks before it builds",
        action: () =>
          plan(page)
            .getByRole("button", { name: "Build", exact: true })
            .click(),
        // The graph exists, and the page goes on to its summary while it runs.
        check: () =>
          expect(page).toHaveURL(/\/graphs\/[^/]+$/, { timeout: 60_000 }),
      },
      {
        subtitle: "Ask your data, in Discover",
        action: () =>
          page
            .getByRole("button", { name: "Explore", exact: true })
            .click({ timeout: 120_000 }),
        async check() {
          await expect(page).toHaveURL(/\/graphs\/[^/]+\/discover/);
          await env.getHarness(AskPanel);
        },
      },
    ],
  },
);
