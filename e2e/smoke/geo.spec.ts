import { DiscoverPage, picked, saveDashboard } from "../support/app";
import { rules } from "../support/seeds";
import { agreedCount, counted, expect, figured, test, unfiltered } from "../support/smoke";

/**
 * The OpenFlights dev graph (infra/dev/examples/openflights/mapping.fossil over `make seed`'s subset):
 * 3,218 airports and the 36,906 direct routes between them. Every number below is the seed's, counted
 * from infra/dev/examples/openflights/data/airports.csv, which `make seed` pins by digest.
 */

const AIRPORTS = 3218;
/** The `count` figure with no filter on the page: every airport, none of them kept out. */
const UNFILTERED = figured(AIRPORTS);

// The suite's first visits to the views compile them in the dev server, and the seed is 160 times
// the shop.
test.describe.configure({ timeout: 300_000 });

/** One tile of every kind and every chart mark, over Airport — the relation a type alone is. */
const DASHBOARD = {
  filters: [{ field: "airport.country" }],
  tiles: [
    { id: "count", kind: "stat", title: "Airports", measure: { op: "count" } },
    { id: "altitude", kind: "stat", title: "Mean altitude", measure: { op: "avg", field: "airport.altitude" } },
    { id: "bar", kind: "chart", span: 1, type: "bar", title: "By country", x: "airport.country", y: { op: "count" } },
    { id: "line", kind: "chart", span: 1, type: "line", title: "Altitude along latitude", x: "airport.lat", y: { op: "avg", field: "airport.altitude" } },
    { id: "area", kind: "chart", span: 1, type: "area", title: "Along longitude", x: "airport.long", y: { op: "count" } },
    { id: "histogram", kind: "chart", span: 1, type: "histogram", title: "By altitude", x: "airport.altitude", y: { op: "count" } },
    { id: "dot", kind: "chart", span: 1, type: "dot", title: "Positions", x: "airport.long", y: { op: "value", field: "airport.lat" } },
    // The fit is what Mosaic pre-aggregates under another tile's brush: kanzo-ui 0.32.0 failed it
    // there with `Binder Error … "t0"`, then `preagg_… does not exist` on every brush after.
    { id: "fit", kind: "chart", span: 1, type: "regression", title: "Altitude against latitude", x: "airport.lat", y: { op: "value", field: "airport.altitude" } },
    { id: "rows", kind: "table", span: 3, title: "Airport rows", columns: ["airport.name", "airport.iataCode", "airport.country"] },
  ],
};

test("the flights graph opens in Graph view: every airport, and the routes between them", async ({ page, env, geoGraph }) => {
  const graph = await (await DiscoverPage.open(page, env, geoGraph)).graph();
  await graph.ready();
  expect(await graph.counts()).toMatch(/^3\.2K nodes · 36\.9K edges$/);
});

test("the flights dashboard draws every tile kind, and holds under a brush and a filter chip", async ({ page, env, geoGraph }) => {
  await saveDashboard(page, geoGraph, picked("Airport"), DASHBOARD);
  const discover = await DiscoverPage.open(page, env, geoGraph, { view: "dashboard" });
  const dashboard = await discover.dashboard();
  const bar = await discover.filters();
  await expect.poll(() => unfiltered(discover, "Airports")).toBe(UNFILTERED);

  // What the editor offers is what this dashboard has one of: a kind or a mark added to kanzo-ui's
  // dashboard fails here until the smoke draws it too.
  await page.getByRole("button", { name: "Add tile" }).click();
  const format = page.getByRole("complementary", { name: "Format" });
  const offered = async (group: string) =>
    [...(await format.getByRole("radiogroup", { name: group }).ariaSnapshot()).matchAll(/radio "([^"]+)"/g)].map((m) => m[1]);
  expect(await offered("Kind")).toEqual(["Figure", "Chart", "Table"]);
  expect(await offered("Mark")).toEqual(["Bar", "Line", "Area", "Histogram", "Scatter", "Fit"]);
  await format.getByRole("button", { name: "Cancel" }).click();

  expect(await (await dashboard.tile("Airports")).text()).toContain("3,218");
  for (const title of ["By country", "Altitude along latitude", "Along longitude", "By altitude", "Positions", "Altitude against latitude"]) {
    await (await (await dashboard.tile(title)).chart()).settled();
  }
  expect(await (await dashboard.tile("By country")).text()).toContain("United States");
  expect(await (await dashboard.tile("Airport rows")).text()).toContain("iataCode");

  // A brush on the altitude histogram, from 4,000 to 8,000 ft: every other tile reads the airports it
  // keeps, the fit pre-aggregated, and the bar names it as a chip.
  await (await (await dashboard.tile("By altitude")).chart()).brush({ x: [4000, 8000] });
  const kept = counted(await agreedCount(discover, { figure: "Airports" }));
  expect(kept).toBeGreaterThan(0);
  expect(kept).toBeLessThan(AIRPORTS);
  await (await (await dashboard.tile("Altitude against latitude")).chart()).settled();
  // A clause chip reads its field and range: *airport.altitude 3976.6 – 7990.0*. It shows once the
  // page delivers the brush's clause, a while after the brush.
  await expect.poll(async () => (await bar.chips()).some((chip) => chip.startsWith("airport.altitude "))).toBe(true);
  await bar.remove("airport.altitude");
  await expect.poll(() => unfiltered(discover, "Airports")).toBe(UNFILTERED);

  // The dashboard's filter chip: the 40 airports in Spain. The control's value list is the library's
  // and has no harness method yet, so it is driven by its roles.
  await bar.open("airport.country");
  await page.getByRole("textbox", { name: "Filter values" }).fill("Spain");
  // Each value with its count over the whole relation.
  await page.getByRole("option", { name: "Spain 40", exact: true }).click();
  await page.keyboard.press("Escape");
  expect(await agreedCount(discover, { figure: "Airports" })).toBe(figured(40));
  // The table pages through the 40, every one of them in Spain.
  const table = await dashboard.tile("Airport rows");
  expect(await table.text()).toContain("1–25 of 40");
  const rows = await Promise.all((await table.host.find({ role: "row" })).map((row) => row.text()));
  expect(rows.filter((row) => !row.includes("country") && !row.includes("Spain"))).toEqual([]);
});

test("leaving Discover with a dashboard filter in force logs nothing, and the page opens again", async ({ page, env, geoGraph }) => {
  // A frame that comes late, as on a busy machine or in a tab in the background: Mosaic batches its
  // queries behind `requestAnimationFrame`, so what a page queues on its way out runs well after it
  // unmounts: a graph detached as the page goes, rather than when the cache collects it, is gone
  // under those queries.
  // DIAGNOSTIC, temporary: the engine's statements, printed to the job's log. Not for merge.
  await page.addInitScript(() => window.localStorage.setItem("keasy:diag", "1"));
  page.on("console", (m) => {
    void Promise.all(m.args().map((a) => a.jsonValue().catch(() => "?")))
      .then((args) => console.log(`[page ${m.type()}] ${m.text().slice(0, 300)} ${JSON.stringify(args).slice(0, 1500)}`))
      .catch(() => {});
  });
  setInterval(() => void page.evaluate(() => console.info("[diag] tick", [...document.querySelectorAll("[role=status]")].map((e) => e.textContent).join(" | "), window.localStorage.getItem("keasy:diag"))).catch(() => {}), 5000).unref();
  await page.addInitScript(() => {
    const frame = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (run) => frame((t) => setTimeout(() => run(t), 250));
  });
  await saveDashboard(page, geoGraph, picked("Airport"), DASHBOARD);
  const discover = await DiscoverPage.open(page, env, geoGraph, { view: "dashboard" });
  await discover.dashboard();
  const bar = await discover.filters();
  await expect.poll(() => unfiltered(discover, "Airports")).toBe(UNFILTERED);

  await bar.open("airport.country");
  await page.getByRole("textbox", { name: "Filter values" }).fill("United States");
  await page.getByRole("option", { name: /^United States \d/ }).click();
  await page.keyboard.press("Escape");
  expect(counted(await agreedCount(discover, { figure: "Airports" }))).toBeLessThan(AIRPORTS);
  // The dashboard hidden, its clause still on the page, the canvas drawing what it keeps.
  await discover.view("Graph");
  // The readout counts the vertices anew for the Graph view, behind the canvas's own reads and the
  // late frames: the smoke's 60 s, as every harness here waits.
  await expect.poll(async () => (await discover.filters()).readout(), { timeout: 60_000 }).toMatch(/ of 3,218 nodes$/);

  // Leaving by a link unmounts the page in the browser: the dashboard withdraws its clause as it
  // goes, and every client still connected asks again. Those queries must not outlive their clients
  // and run once the graph is detached (the guard fails the test on the `Catalog Error` they logged).
  // A `goto` would reload the page and tear nothing down.
  await page.getByRole("navigation", { name: "breadcrumb" }).getByRole("link", { name: "Graphs" }).click();
  await expect(page.getByPlaceholder("Search graphs...")).toBeVisible();
  await page.goBack();
  const graph = await discover.graph();
  await graph.ready();
  await expect.poll(() => graph.counts()).toMatch(/^3\.2K nodes · 36\.9K edges$/);
});

test("the flights rules find what the seed lacks: IATA codes, four-letter ICAO codes, time zones, and flag high airports", async ({ page, env, geoGraph }) => {
  // Beside the dashboard: on CI's software GPU the canvas's layout shares the CPU with rudof, and the
  // check that takes ~10 s beside the dashboard took ~3 min beside the canvas.
  const discover = await DiscoverPage.open(page, env, geoGraph, { view: "dashboard" });
  const panel = await discover.rules();
  // infra/dev/examples/openflights/rules.ttl, dropped on the badge as a person drops it.
  await panel.drop("rules.ttl", rules("openflights"));
  await expect.poll(() => panel.tally(), { timeout: 30_000 }).toBe("Not checked");
  // 288 airports carry a result of either severity (44 ∪ 245, one in both), so 2,930 conform.
  expect(await panel.check()).toBe("All 3,218 nodes checked · 2,930 conform");

  const airport = await panel.rule("Airport");
  // airports.csv: 20 rows with an empty `iata`; 24 whose `icao` is not four capitals (CAJ4, S31, VA1P,
  // …); 29 with an empty `timezone`, a warning; 218 whose `altitude` is above 4,000 ft, a warning too.
  // Nothing else: every position is in range and every route lands on an airport.
  expect(await airport.findings()).toHaveLength(4);
  const expected = [
    ["An airport with scheduled routes has a three-letter IATA code.", "Violation", 20],
    ["An ICAO airport code is four letters.", "Violation", 24],
    ["The airport has no IANA time zone.", "Warning", 29],
    ["A high-altitude airport: takeoff performance is limited.", "Warning", 218],
  ] as const;
  for (const [message, severity, flagged] of expected) {
    const finding = await airport.finding(message);
    expect(await finding.severity(), message).toBe(severity);
    expect(await finding.flagged(), message).toBe(flagged);
  }
  // The tally counts results, as the badge does: 20 + 24 violations, 29 + 218 warnings.
  expect(await airport.state()).toBe("44 violations · 247 warnings");

  // Show puts the finding's airports on the page.
  expect(await airport.show("The airport has no IANA time zone.")).toBe(29);
  await expect.poll(() => discover.kept()).toBe("29");

  // The rule's own Show is every airport it flags, each once, of either severity: 20 + 24 violations
  // share no airport, two of the 29 without a time zone are high too (245 with a warning), and one
  // airport has both a violation and a warning — 288.
  expect(await airport.showAll()).toBe(288);
  await expect.poll(() => discover.kept()).toBe("288");
});
