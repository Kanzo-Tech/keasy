import { expect } from "@playwright/test";

import { DiscoverPage, picked, saveDashboard } from "../support/app";
import { seedGraph } from "../support/seeds";
import { demo } from "./record";

/**
 * The stations by the year they opened, by the share of their rides that were electric, and by the
 * share ridden by members. Saved rather than automatic: the automatic dashboard charts the first
 * columns in the graph's order, and the year and the electric share are not both among them.
 */
const DASHBOARD = {
  filters: [],
  tiles: [
    { id: "year", kind: "chart", span: 1, type: "bar", x: "station.yearOpened", y: { op: "count" } },
    { id: "electric", kind: "chart", span: 1, type: "histogram", x: "station.electric", y: { op: "count" } },
    { id: "members", kind: "chart", span: 1, type: "histogram", x: "station.members", y: { op: "count" } },
  ],
};

/** What the filters keep, as a number. */
const kept = async (discover: DiscoverPage) => Number((await discover.kept()).replaceAll(",", ""));

/**
 * Crossfiltering over New York's bike share: every chart filters the others and the graph. The
 * stations where four rides in five are electric are brushed, and the year chart moves to 2020–2023:
 * the nearly all-electric stations are the new ones. A click on 2020 keeps both filters; the Graph
 * view — on a map, set off camera — shows the same stations. Off camera: the dashboard saved, the
 * Graph view on the map with the rides hidden and the dots Tiny.
 */
demo("bikes-crossfilter", "Crossfiltering over New York's bike share: a brush, a click, and the same stations on the map", {
  async arrange({ page, env }) {
    const id = await seedGraph(page, "bikeshare", { name: "Demo · New York by bike" });
    await saveDashboard(page, id, picked("Station"), DASHBOARD);
    const discover = await DiscoverPage.open(page, env, id);
    // The Graph view set for step 4, then the dashboard the story starts on.
    const graph = await discover.onMap();
    await (await discover.settings()).pointSize("Tiny");
    // The dock closed, as in bikes-map-time: an empty Info panel took a third of the frame.
    await discover.closeDock();
    await discover.view("Dashboard");
    const dashboard = await discover.dashboard();
    await dashboard.settled();
    return { discover, graph, dashboard, bar: await discover.filters() };
  },

  steps: ({ discover, graph, dashboard, bar }, { page }) => {
    /** What step 3 kept, for step 4 to find again on the map. */
    let both = Number.NaN;
    return [
      {
        subtitle: "Three charts over the same 2,393 stations",
        check: () => expect.poll(() => discover.kept()).toBe("2,393"),
      },
      {
        subtitle: "Brush the stations where 4 in 5 rides are electric",
        // To 100, which the brush inverts to 99.9: the 6 stations at 100 % stay out (733 of 739). Past
        // it the brush reaches the axis's end and its chip reads a share over 100 (100.8), which no
        // take should show; a histogram brush held to its data is kanzo-ui's to decide.
        async action() {
          await (await (await dashboard.tile("Count by station.electric")).chart()).brush({ x: [80, 100] });
          // Off the chart, so its tip does not float over the steps after.
          await page.mouse.move(8, 8);
        },
        // 733 at 80 exactly; the share runs in tenths, so an edge a pixel off reads 675–823 (81 or 79).
        async check() {
          await expect.poll(() => kept(discover)).toBeGreaterThanOrEqual(675);
          expect(await kept(discover)).toBeLessThanOrEqual(823);
          await dashboard.settled();
        },
        poster: true,
      },
      {
        subtitle: "Click 2020: both filters at once",
        action: async () => (await (await dashboard.tile("Count by station.yearOpened")).chart()).pick({ y: "2020" }),
        // 212 of the 733 opened in 2020, more than in any other year. The bars are categories, so the
        // year is its text.
        async check() {
          await expect.poll(() => kept(discover)).toBeLessThan(280);
          both = await kept(discover);
          expect(both).toBeGreaterThan(150);
        },
      },
      {
        subtitle: "The same stations, on the map",
        async action() {
          await discover.view("Graph");
          await graph.ready();
        },
        async check() {
          await expect.poll(() => kept(discover)).toBe(both);
          const chips = await bar.chips();
          expect(chips.some((chip) => /\belectric\b/.test(chip))).toBe(true);
          expect(chips.some((chip) => /\byearOpened\b/.test(chip))).toBe(true);
        },
      },
    ];
  },
});
