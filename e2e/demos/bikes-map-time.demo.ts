import { expect } from "@playwright/test";
import { TimelineHarness } from "@kanzo-tech/testing";

import { DiscoverPage } from "../support/app";
import { seedGraph } from "../support/seeds";
import { demo } from "./record";

/**
 * Where Play ends, and what it leaves lit. Until kanzo-ui 0.63.0 a window over every bar is cleared,
 * leaving Play nothing to play, so the window stops one bar short, at 2025: 2,183 stations, all but
 * the 210 opened in 2026. From 0.63.0 a window brushed end to end stays and filters (ui #386): set
 * `PLAY` to `{ edge: 2027, last: 2026, lit: "2,393" }` with the bump, and the take plays every year.
 */
const PLAY = { edge: 2026, last: 2025, lit: "2,183" };

/** The year the timeline's window ends at; NaN with no window. */
const end = async (timeline: TimelineHarness) => Number((await timeline.range())?.slice(-4) ?? Number.NaN);

/**
 * The graph read two ways at once, where and when: New York's 2,393 bike share stations as the force
 * layout leaves them, a cloud, then put on a map on camera (x = long, y = lat), so the cloud snaps
 * into the city; then the timeline under it, over the year each station opened — 2013–2016, the 548
 * the network started with, then the years played (`PLAY`). Off camera: the
 * 40,089 rides hidden so the dots read, the dots Tiny, and the timeline set to `yearOpened`
 * (`xsd:gYear`). STORYBOARD.md has every figure's query.
 */
demo("bikes-map-time", "New York by bike, on a map and a timeline: the force layout's cloud becomes the city, then the network grows", {
  async arrange({ page, env }) {
    const id = await seedGraph(page, "bikeshare", { name: "Demo · New York by bike" });
    const discover = await DiscoverPage.open(page, env, id);
    const graph = await discover.graph();
    await graph.ready();
    await graph.pause();
    const settings = await discover.settings();
    await settings.pointSize("Tiny");
    await settings.edges("None");
    await settings.labels("None");
    await settings.timeline("yearOpened");
    await discover.panel("Info");
    const timeline = await env.getHarness(TimelineHarness.with({ title: /^Timeline: / }));
    return { discover, graph, settings, timeline, bar: await discover.filters() };
  },

  steps: ({ discover, graph, settings, timeline, bar }, { page }) => [
    {
      subtitle: "2,393 stations and the rides between them",
      // Woken, so the cloud is moving when the map takes over.
      action: () => graph.run(),
      async check() {
        expect(await timeline.range()).toBeNull();
        await expect.poll(() => graph.counts()).toMatch(/\b(2,393|2\.4K) nodes\b/);
      },
    },
    {
      subtitle: "Put it on a map: longitude across, latitude up",
      async action() {
        await discover.panel("Settings");
        await settings.placement("Map", { x: "long", y: "lat" });
        await discover.panel("Info");
      },
      // On the map the positions are the data's and nothing lays out.
      async check() {
        await expect.poll(() => graph.counts()).toMatch(/\b(2,393|2\.4K) of (2,393|2\.4K) (nodes )?placed\b/);
        await expect(page.getByRole("button", { name: /^(Resume|Run) the layout$/ })).toBeVisible();
      },
      poster: true,
    },
    {
      subtitle: "2013–2016: the 548 stations it started with",
      // A bar is its year: 2016's runs from 2016 to 2017, so the window ends at 2017's edge.
      action: () => timeline.brush([2013, 2017]),
      async check() {
        // The window is whole years and inclusive: 2016 is in it.
        expect(await timeline.range()).toBe("2013 – 2016");
        await expect.poll(() => discover.kept()).toBe("548");
      },
    },
    {
      subtitle: "Play: the city fills in, year by year",
      // Play runs inside the window, accumulating, to the window's last bar (`PLAY`).
      async action() {
        await bar.remove("yearOpened");
        await timeline.brush([2013, PLAY.edge]);
        await timeline.play();
        await expect.poll(() => end(timeline), { timeout: 120_000 }).toBe(PLAY.last);
        // At its end Play stops by itself with the whole range kept; this only makes sure.
        await timeline.pause();
      },
      async check() {
        expect(await timeline.range()).toBe(`2013 – ${PLAY.last}`);
        await expect.poll(() => discover.kept()).toBe(PLAY.lit);
      },
    },
  ],
});
