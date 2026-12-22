import { expect, test } from "../support/fixtures";
import { api, RDF } from "../support/stack/api";

test("an RDF file imports as a graph: read, named, written as GraphAr, and opened", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/graphs");
  await page.getByRole("button", { name: "More ways to create graphs" }).click();
  await page.getByRole("menuitem", { name: "Import RDF" }).click();
  await expect(page).toHaveURL(/\/graphs\/new\/import$/);

  await page.getByRole("treeitem", { name: `@${RDF}` }).click();
  const file = page.getByRole("treeitem", { name: /shop\.ttl/ });
  await file.hover();
  await file.getByRole("button", { name: "Add" }).click();
  await expect(page.getByText(`@${RDF}/shop.ttl`)).toBeVisible();

  // The shop's eight people and twelve orders, and the eight mailboxes they link to.
  await expect(page.getByText("120 triples make 3 types and 2 edge types.")).toBeVisible({ timeout: 60_000 });
  const row = (name: string) => page.getByRole("row").filter({ has: page.getByRole("textbox", { name: `Name of ${name}` }) });
  await expect(row("Person")).toContainText("8");
  await expect(row("Order")).toContainText("12");
  await page.getByRole("textbox", { name: "Name of Order" }).fill("Purchase");
  await page.getByRole("textbox", { name: "Name of Order" }).blur();

  await page.getByRole("textbox", { name: "Name", exact: true }).fill("e2e import");
  await page.getByRole("button", { name: "Create graph", exact: true }).click();
  await expect(page).toHaveURL(/\/graphs\/[0-9a-f-]{36}$/);
  const id = /\/graphs\/([0-9a-f-]{36})$/.exec(page.url())![1]!;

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
  expect(graph.import).toEqual({ files: [`@${RDF}/shop.ttl`], names: { Order: "Purchase" } });
  // The overview reads the graph written: its types as the import named them.
  await page.reload();
  await expect(page.getByText("Purchase", { exact: true }).first()).toBeVisible({ timeout: 30_000 });
});
