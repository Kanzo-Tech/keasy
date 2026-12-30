import { expect } from "@playwright/test";
import type { ChartHarness, FilterBarHarness } from "@kanzo-tech/testing";

import { DiscoverPage, picked, saveDashboard } from "../support/app";
import { scriptModel } from "../support/model";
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

/**
 * The question Ask is asked about the stations the filters keep, said in full — the agent's prompt
 * names no page filter, so "these stations" would leave it to guess — and what answers it: the five
 * with the most trips started in the seed's month. Of the 213 stations opened in 2020 with at least
 * 80 % of their rides electric (`select name, trips from 'stations.csv' where electric >= 80 and
 * year_opened = 2020 order by trips desc limit 5`): West End Ave & W 60 St 6,658, W 48 St &
 * Rockefeller Plaza 2,982, W 51 St & Rockefeller Plaza 2,260, E 50 St & Park Ave 2,210, Melrose Ave &
 * E 150 St 2,012 — the same five over the brush's 212 (80 to 99.9) and with its edge a tenth either
 * way. Over every station the first is W 21 St & 6 Ave (13,767): an answer that ignored the filter
 * names it, and the take fails.
 */
const QUESTION = "Of the stations opened in 2020 with at least 80% electric rides, which 5 had the most trips? Chart their trips.";
/** The five, in the order the data ranks them, with their trips. */
const FIVE = [
  ["West End Ave & W 60 St", 6658],
  ["W 48 St & Rockefeller Plaza", 2982],
  ["W 51 St & Rockefeller Plaza", 2260],
  ["E 50 St & Park Ave", 2210],
  ["Melrose Ave & E 150 St", 2012],
] as const;
const UNFILTERED = "W 21 St & 6 Ave";

/**
 * `DEMO_MODEL=connected` asks the workspace's own model, the one connected in Settings: the take is
 * checked against the data, by the answer's first row, not by its words. Unset, the e2e double
 * (`support/model.ts`) answers with the reading a model gives — the five stations by their trips,
 * the question's two filters said — and the engine reads it from the data as it reads any model's.
 */
const CONNECTED = process.env.DEMO_MODEL === "connected";
if (process.env.DEMO_MODEL && !CONNECTED) throw new Error(`DEMO_MODEL is connected or unset, not ${process.env.DEMO_MODEL}`);
/**
 * A breakdown, not a list: a list shows a property and ranks by nothing — the rehearsal's double drew
 * five names in no order, Melrose Ave missing — where a breakdown by name ranks by its measure, the
 * trips, and draws them.
 */
const READING = {
  reading: "the five stations with the most trips",
  answer: "breakdown",
  measure: { agg: "sum", of: "Station.trips" },
  group: "Station.name",
  show: null,
  filters: [{ is: "Station.yearOpened=2020" }, { field: "Station.electric", op: ">=", value: "80" }],
  top: 5,
};

/**
 * Where the electric brush starts so that its chip reads 80, found off camera. A drag lands on whole
 * pixels, about a fifth of a point of share each here, so 80 asked for read 79.9 (rehearsal,
 * 2026-12-30). Brushed, read, cleared and moved by what it missed, up to four times, until the chip's
 * low end is 80.0, or failing that the nearest at or past 80 (80.1, 80.2): never under it.
 */
async function calibrate(chart: ChartHarness, bar: FilterBarHarness): Promise<number> {
  let start = 80;
  let best = Number.NaN;
  for (let tries = 0; tries < 4; tries++) {
    await chart.brush({ x: [start, 100] });
    const chip = (await bar.chips()).find((c) => /\belectric\b/.test(c)) ?? "";
    const low = Number(/(\d+(?:\.\d+)?)\s*[–-]/.exec(chip)?.[1] ?? Number.NaN);
    await bar.remove("electric");
    if (low >= 80 && !(best <= low)) best = start;
    if (low === 80) return start;
    start += 80 - low + (low < 80 ? 0.02 : -0.02);
  }
  if (Number.isNaN(best)) throw new Error("the electric brush never started at 80 or past it");
  return best;
}

/** What the filters keep, as a number. */
const kept = async (discover: DiscoverPage) => Number((await discover.kept()).replaceAll(",", ""));

/**
 * Explore, end to end, over New York's bike share: every chart filters the others and the graph, and
 * Ask answers over what they keep. The stations where four rides in five are electric are brushed,
 * and the year chart moves to 2020–2023: the nearly all-electric stations are the new ones. A click
 * on 2020 keeps both filters; the Graph view — on a map, set off camera — shows the same stations;
 * and Ask, docked throughout, names the five of them with the most trips. Off camera: the dashboard
 * saved, the Graph view on the map with the dots Tiny, and Ask in the dock, which the view keeps.
 * The timeline's Play is bikes-map-time's, not repeated here.
 */
demo("bikes-explore", "Explore over New York's bike share: a brush, a click, the same stations on the map, and Ask over them", {
  async arrange({ page, env }) {
    if (!CONNECTED) {
      await scriptModel(page, {
        turns: [
          { when: QUESTION, once: true, reply: { tool: "show", input: READING } },
          { when: QUESTION, reply: { text: "[[chart-1]]" } },
        ],
        pace: { wait: 1_200, perWord: 25 },
      });
    }
    const id = await seedGraph(page, "bikeshare", { name: "Demo · New York by bike" });
    await saveDashboard(page, id, picked("Station"), DASHBOARD);
    const discover = await DiscoverPage.open(page, env, id);
    // The Graph view set for step 4, then the dashboard the story starts on.
    const graph = await discover.onMap();
    await (await discover.settings()).pointSize("Tiny");
    // Ask in the dock from the first frame: the view keeps it from Graph to Dashboard, and it is where
    // the take ends. Not an empty Info panel, which took a third of the frame (rehearsal, 2026-12-30).
    const ask = await discover.ask();
    await ask.warmUp();
    await discover.view("Dashboard");
    const dashboard = await discover.dashboard();
    await dashboard.settled();
    const bar = await discover.filters();
    // Off camera: where the brush starts for its chip to read 80; the page is left unfiltered.
    const start = await calibrate(await (await dashboard.tile("Count by station.electric")).chart(), bar);
    await page.mouse.move(8, 8);
    await expect.poll(() => discover.kept()).toBe("2,393");
    await dashboard.settled();
    return { discover, graph, dashboard, ask, bar, start };
  },

  steps: ({ discover, graph, dashboard, ask, bar, start }, { page }) => {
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
          const chart = await (await dashboard.tile("Count by station.electric")).chart();
          await chart.brush({ x: [start, 100] });
          // Off the chart, so its tip does not float over the steps after.
          await page.mouse.move(8, 8);
        },
        // 733 at 80 exactly; the share runs in tenths, so an edge a pixel off reads 675–823 (81 or 79).
        async check() {
          await expect.poll(() => kept(discover)).toBeGreaterThanOrEqual(675);
          expect(await kept(discover)).toBeLessThanOrEqual(823);
          await dashboard.settled();
        },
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
      {
        subtitle: "Ask about them: the top 5 by trips",
        async action() {
          await (await ask.composer()).ask(QUESTION);
        },
        // Checked against the data, not the words: the answer's rows are the five the data ranks, in
        // its order, each with its trips; and the first over every station is named nowhere.
        async check() {
          const answers = await ask.composer();
          await answers.answer();
          const rows = (await answers.rows()).map((row) => Object.values(row).join(" "));
          expect(rows).toHaveLength(FIVE.length);
          FIVE.forEach(([name, trips], i) => {
            expect(rows[i]).toContain(name);
            expect(rows[i]!.replace(/[,.\s]/g, "")).toContain(String(trips));
          });
          await expect(page.getByRole("complementary", { name: "Ask panel" })).not.toContainText(UNFILTERED);
        },
        poster: true,
      },
    ];
  },
});
