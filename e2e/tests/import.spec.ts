import { expect, test } from "../support/fixtures";
import { api, RDF } from "../support/stack/api";

test("an RDF file imports as a graph: read, named, built as GraphAr, and opened", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/graphs");
  await page.getByRole("button", { name: "More ways to create graphs" }).click();
  await page.getByRole("menuitem", { name: "Import RDF" }).click();
  await expect(page).toHaveURL(/\/graphs\/new\/import$/);

  // Add from a connection: a page of ⌘K, one search over every connection's RDF files.
  await page.getByRole("button", { name: "Add from a connection" }).click();
  await page.getByRole("combobox").fill(`@${RDF}/shop`);
  await page.getByRole("option", { name: /shop\.ttl/ }).click();
  await page.getByRole("button", { name: /^Done/ }).click();
  await expect(page.getByRole("cell", { name: "shop.ttl", exact: true })).toBeVisible();

  // Read in the page, which is what lets Build graph go.
  await expect(page.getByText("1 file read")).toBeVisible({ timeout: 60_000 });

  // The name is an Editable: its field is there only once the name is clicked.
  await page.getByLabel("Rename", { exact: true }).click();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("e2e import");
  await page.getByRole("button", { name: "Build graph", exact: true }).click();
  await expect(page).toHaveURL(/\/graphs\/[0-9a-f-]{36}(\/discover)?/);
  const id = /\/graphs\/([0-9a-f-]{36})/.exec(page.url())![1]!;

  let ended: { status: string; problem?: unknown } | undefined;
  await expect
    .poll(
      async () => {
        const graph = (await api(page).GET("/v1/graphs/{id}", { params: { path: { id } } })).data!;
        if (["completed", "failed", "cancelled"].includes(graph.status)) ended = graph;
        return ended?.status;
      },
      { timeout: 120_000, intervals: [1_000, 2_000, 5_000] },
    )
    .toBeDefined();
  expect(ended, JSON.stringify(ended?.problem)).toMatchObject({ status: "completed" });
  const graph = (await api(page).GET("/v1/graphs/{id}", { params: { path: { id } } })).data!;
  expect(graph.import).toEqual({ files: [`@${RDF}/shop.ttl`] });
  // A run watched to its end opens what it wrote.
  await expect(page).toHaveURL(new RegExp(`/graphs/${id}/discover`), { timeout: 30_000 });
});
