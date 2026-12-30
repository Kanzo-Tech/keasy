import { readFileSync } from "node:fs";
import { expect } from "@playwright/test";

import { DiscoverPage } from "../support/app";
import { api, createGraph, MISSING } from "../support/stack/api";
import { test } from "../support/fixtures";
import { expectProblem } from "../support/stack/problem";

test("01 a graph that does not exist opens in discover as graph/not-found", async ({ page }) => {
  await page.goto(`/graphs/${MISSING}/discover`);
  // The suite's first visit to discover: the dev server builds the page's client chunks after load,
  // so this gets 02's budget rather than a cached page's.
  await expectProblem(page, "graph/not-found", { within: 10_000 });
});

test("02 a graph that has not completed opens in discover as graph/not-completed", async ({ page }) => {
  const id = await createGraph(page, { draft: true });
  await page.goto(`/graphs/${id}/discover`);
  await expectProblem(page, "graph/not-completed", { within: 10_000 });
});

test("17 a rules file rudof cannot read is rules/refused in the rules' popover, and nothing is saved", async ({ page, env, builtGraph }) => {
  const rules = await (await DiscoverPage.open(page, env, builtGraph)).rules();
  expect(await rules.tally()).toBe("No rules");
  await rules.open();
  // Dropped as a person drops it: the server reads it with rudof and refuses it where Turtle stops.
  await rules.drop("broken.ttl", "@prefix sh: <http://www.w3.org/ns/shacl#> .\n<#S> a sh:NodeShape ;\n  sh:path .\n");
  await expectProblem(page, "rules/refused", { within: 20_000 });
  expect((await api(page).GET("/v1/graphs/{id}/rules", { params: { path: { id: builtGraph } } })).data).toBeNull();
});

test("the tile editor is the Dashboard view's: Graph view hides it, and its draft comes back with Dashboard", async ({ page, env, builtGraph }) => {
  const discover = await DiscoverPage.open(page, env, builtGraph, { view: "dashboard" });
  await discover.dashboard();
  const format = page.getByRole("complementary", { name: "Format" });
  await page.getByRole("button", { name: "Add tile" }).click();
  // Each axis has a Title of its own (kanzo-ui 0.55); the tile's is the last field of the editor.
  const title = format.getByRole("textbox", { name: "Title" }).last();
  await title.fill("Kept across views");

  await discover.view("Graph");
  await expect(format).toBeHidden();

  await discover.view("Dashboard");
  await expect(title).toHaveValue("Kept across views");
});

test("the view and the dock's panel are the URL's: a link opens them, and pressing them writes it", async ({ page, env, builtGraph }) => {
  const settings = page.getByRole("complementary", { name: "Settings panel" });
  const discover = await DiscoverPage.open(page, env, builtGraph, { view: "dashboard", panel: "settings" });
  const [views, dock] = [await discover.views(), await discover.dock()];
  expect(await views.current()).toBe("Dashboard");
  expect(await dock.current()).toBe("Settings");

  // Graph keeps the panel the dock holds; the URL names only what differs from the bare page.
  await discover.view("Graph");
  await expect(page).toHaveURL(/\/discover\?panel=settings$/);
  await expect(settings).toBeVisible();

  // Pressing the panel the dock holds collapses it, and a reload opens the page as it was left.
  await dock.close();
  await expect(page).toHaveURL(/\/discover\?panel=none$/);
  await expect(settings).toBeHidden();
  await page.reload();
  // The hook is installed again on every load: the environment outlives the reload.
  expect(await (await discover.views()).current()).toBe("Graph");
  const graph = await discover.graph();
  await graph.ready();
  await expect.poll(() => graph.counts()).toMatch(/^20 nodes/);
  expect(await (await discover.dock()).current()).toBeNull();

  // Switching views keeps the dock: the panel open beside the graph is open beside the dashboard,
  // and back again.
  await discover.panel("Ask");
  await discover.view("Dashboard");
  await expect(page).toHaveURL(/\/discover\?view=dashboard&panel=ask$/);
  expect(await (await discover.dock()).current()).toBe("Ask");
  await discover.view("Graph");
  await expect(page).toHaveURL(/\/discover\?panel=ask$/);
  expect(await (await discover.dock()).current()).toBe("Ask");
});

test("rules are validated over the graph's triples: what fails, what conforms, and over the page's subset", async ({ page, env, builtGraph }) => {
  const discover = await DiscoverPage.open(page, env, builtGraph);
  const rules = await discover.rules();
  // The suite's own rules over its fixtures (e2e/fixtures/vocab/shop.ttl), dropped on the badge's popover as a person drops them.
  await rules.drop("shop.ttl", readFileSync(new URL("../fixtures/vocab/shop.ttl", import.meta.url), "utf8"));

  // Nothing validates by itself: the badge says so until Check is pressed.
  await expect.poll(() => rules.tally()).toBe("Not checked");

  // Over the whole graph: the two people outside GB and US break the Person rule; every order
  // keeps its own.
  expect(await rules.check()).toBe("All 20 nodes checked · 18 conform");
  // The badge reads the tally in either view: here, the two people.
  await expect.poll(() => rules.tally()).toBe("2 violations");
  const shipping = await (await rules.rule("Person")).finding("Ships only to GB and US");
  const order = await rules.rule("Order");
  await expect.poll(() => order.state()).toBe("In order");

  // Show puts the finding's vertices on the page as its clause.
  expect(await shipping.show()).toBe(2);
  await expect.poll(() => discover.kept()).toBe("2");
  // The rules' own clause is no filter of theirs: the check is not out of date for it.
  expect(await rules.stale()).toBeNull();
  expect(await rules.tally()).toBe("2 violations");
  await shipping.hide();

  // A rule's own Show puts every vertex it flags on the page, of any severity: here the same two
  // people. A rule that flags nothing offers none.
  const people = await rules.rule("Person");
  expect(await order.offersShowAll()).toBe(false);
  expect(await people.showAll()).toBe(2);
  await expect.poll(() => discover.kept()).toBe("2");
  await people.hideAll();
  await expect.poll(() => discover.counts()).toMatch(/^20 nodes/);

  // What conforms is the focus nodes rudof names beside its Shape Fragment: six people and every order.
  await rules.conforms();
  await expect.poll(() => discover.kept()).toBe("18");
  expect(await rules.stale()).toBeNull();
  await rules.conforms(false);
  await expect.poll(() => discover.counts()).toMatch(/^20 nodes/);
  await rules.close();

  // A subset picked elsewhere on the page leaves the last check behind, and keeps its tally until
  // Check again: then the rules check the four people in the US, all of whom the Person rule admits.
  expect(await (await discover.search()).filter("country:US", 4)).toBe(4);
  await expect.poll(() => discover.kept()).toBe("4");
  const subset = await discover.rules();
  expect(await subset.stale()).toBe("Filter changed since the last check");
  // The tally is kept, and its name says it is out of date.
  expect(await subset.tally()).toBe("2 violations, out of date");
  expect(await subset.check()).toBe("4 of 20 nodes checked · 4 conform");
  expect(await subset.stale()).toBeNull();
  const person = await subset.rule("Person");
  await expect.poll(() => person.state()).toBe("In order");
});
