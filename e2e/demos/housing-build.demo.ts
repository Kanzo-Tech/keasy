import { expect } from "@playwright/test";

import { DiscoverPage } from "../support/app";
import { mapping } from "../support/seeds";
import { api, BASE_URL, createGraph, EXAMPLES, LOCATIONS } from "../support/stack/api";
import { demo } from "./record";

/**
 * How keasy.github.io's housing story was built, in keasy: the housing example's fossil mapping in
 * the editor, built in the browser, and the graph the story reads, opened in Discover. The story on the site attaches the
 * GraphAr this run writes; the video is the same graph made on camera.
 */
demo("housing-build", "Three INE tables become a graph of Spain's empty homes", {
  async arrange({ page }) {
    // Its program reads the suite's examples location, which the demos' setup does not create
    // (support/stack/locations.setup.ts): this one take has the Owner create it, as only an Owner
    // may, and a recording of it leaves it in the workspace. 409: created before.
    const examples = LOCATIONS.find((c) => c.name === EXAMPLES)!;
    const owner = await page.context().browser()!.newContext({ storageState: ".auth/owner.json", baseURL: BASE_URL });
    const status = await api(await owner.newPage())
      .POST("/v1/external-locations", { body: examples })
      .then(() => 201, (refused: { status?: number }) => refused.status);
    await owner.close();
    expect([201, 409], EXAMPLES).toContain(status);
    // A draft holding the example's mapping, made off camera: the take starts in the editor, the
    // fossil program on screen, as a user who wrote it would see it.
    const id = await createGraph(page, { draft: true, name: "Demo · Spanish housing", script: mapping("housing") });
    await page.goto(`/graphs/new?draft=${id}`);
    await expect(page.getByRole("button", { name: "Build graph", exact: true })).toBeEnabled();
    return { id };
  },

  steps: ({ id }, { page, env }) => [
    {
      subtitle: "Three INE tables, mapped by one fossil program",
      // The editor checks the program as it opens: Build enabled is the program read without a finding.
      check: () => expect(page.getByRole("button", { name: "Build graph", exact: true })).toBeEnabled(),
    },
    {
      subtitle: "Build it — the graph is written in your browser",
      action: () => page.getByRole("button", { name: "Build graph", exact: true }).click(),
      async check() {
        // The build goes on to the graph's summary as soon as the graph exists.
        await expect(page).toHaveURL(new RegExp(`/graphs/${id}$`));
        await expect
          .poll(async () => (await api(page).GET("/v1/graphs/{id}", { params: { path: { id } } })).data!.status, {
            timeout: 120_000,
            intervals: [1_000, 2_000],
          })
          .toBe("completed");
        await page.getByRole("button", { name: "Explore", exact: true }).click();
        await expect(page).toHaveURL(new RegExp(`/graphs/${id}/discover`));
      },
    },
    {
      subtitle: "52 provinces and 3,139 towns, each in its province",
      async action() {
        const graph = await (await env.getHarness(DiscoverPage)).graph();
        await graph.ready();
        // Framed, so the poster is the graph and not the empty grid its first frames draw.
        await graph.frame();
      },
      // 52 + 3,139 vertices, 3,139 edges: `checks.sql` in keasy.github.io's data/stories/housing.
      check: async () => expect.poll(async () => (await env.getHarness(DiscoverPage)).counts()).toMatch(/^3\.2K nodes · 3\.1K edges/),
    },
    {
      subtitle: "On the map: every town at the IGN's point for its capital",
      // The story draws the graph this way. Longitude across and latitude up are the vertices' own
      // columns; the 26 towns the IGN marks no capital for have no position, so 3,165 of 3,191 are
      // placed (`checks.sql`'s map check).
      async action() {
        const discover = await env.getHarness(DiscoverPage);
        const graph = await discover.graph();
        await graph.pause();
        const settings = await discover.settings();
        await settings.placement("Map", { x: "longitude", y: "latitude" });
        await discover.panel("Info");
        await graph.frame();
      },
      check: async () =>
        expect.poll(async () => (await env.getHarness(DiscoverPage)).counts()).toMatch(/\b(3,165|3\.2K) of (3,191|3\.2K) (nodes )?placed\b/),
      poster: true,
    },
    {
      subtitle: "Find Ourense, the province with most homes empty",
      // By its name: a vertex's free text is its title, and Discover titles a vertex by its IRI, which
      // carries the INE's code. The palette is left open on its answer, the province and its capital,
      // for the subtitle's reading time and the tail: closing it kept no filter on this page in the
      // takes, so the answer is what the step shows. `GraphSearch.filter` closes the palette, so the
      // two calls are Playwright's own.
      async action() {
        await page.getByRole("button", { name: /Find anything in the graph/ }).click();
        await page.getByRole("combobox").fill("name:Ourense");
      },
      check: () => expect(page.getByText(/^2 matches\b/)).toBeVisible(),
    },
  ],
});
