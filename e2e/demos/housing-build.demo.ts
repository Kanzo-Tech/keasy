import { expect } from "@playwright/test";

import { DiscoverPage } from "../support/app";
import { mapping } from "../support/seeds";
import { api, createGraph } from "../support/stack/api";
import { demo } from "./record";

/**
 * How keasy.github.io's housing story was built, in keasy: the housing example's mapping, run in the
 * browser, and the graph the story reads, opened in Discover. The story on the site attaches the
 * GraphAr this run writes; the video is the same graph made on camera.
 */
demo("housing-build", "Three INE tables become a graph of Spain's empty homes", {
  async arrange({ page }) {
    // Created and submitted off camera: the take starts on the graph's page, its mapping shown.
    const id = await createGraph(page, { name: "Demo · Spanish housing", script: mapping("housing") });
    await page.goto(`/graphs/${id}`);
    await expect(page.getByRole("button", { name: "Run", exact: true })).toBeEnabled();
    return { id };
  },

  steps: ({ id }, { page, env }) => [
    {
      subtitle: "Three tables from Spain's statistics office, one mapping",
      check: () => expect(page.getByRole("button", { name: "Run", exact: true })).toBeEnabled(),
    },
    {
      subtitle: "Run it — the graph is written in your browser",
      action: () => page.getByRole("button", { name: "Run", exact: true }).click(),
      async check() {
        await expect
          .poll(async () => (await api(page).GET("/v1/graphs/{id}", { params: { path: { id } } })).data!.status, {
            timeout: 120_000,
            intervals: [1_000, 2_000],
          })
          .toBe("completed");
        await expect(page.getByRole("button", { name: "Explore" })).toBeEnabled();
      },
    },
    {
      subtitle: "52 provinces and 3,139 towns, each in its province",
      async action() {
        await page.getByRole("button", { name: "Explore" }).click();
        const discover = await env.getHarness(DiscoverPage);
        await (await discover.graph()).ready();
      },
      // 52 + 3,139 vertices, 3,139 edges: `checks.sql` in keasy.github.io's data/stories/housing.
      check: async () => expect.poll(async () => (await env.getHarness(DiscoverPage)).counts()).toMatch(/^3\.2K nodes · 3\.1K edges/),
      poster: true,
    },
    {
      subtitle: "Find Ourense, the province with most homes empty",
      // By its name: a vertex's free text is its title, and Discover titles a vertex by its IRI, which
      // carries the INE's code. `filter` waits for the palette to count the 2 matches, the province
      // and its capital. Closing the palette keeps no filter on this page today, so the step shows
      // the palette's answer and asserts nothing after it.
      action: async () => (await (await env.getHarness(DiscoverPage)).search()).filter("name:Ourense", 2),
      check: async () => expect.poll(async () => (await env.getHarness(DiscoverPage)).counts()).toMatch(/^3\.2K nodes/),
    },
  ],
});
