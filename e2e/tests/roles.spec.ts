import { expect, test } from "../support/fixtures";

import { signIn } from "../support/auth/sign-in";
import { ConnectionsPage } from "../support/app";
import { api, createGraph } from "../support/stack/api";

/** A connection the instance declares (infra/dev/bootstrap.json): the workspace owns it, no person. */
const SEEDED = "Demos";

test.describe("a member with no role", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("is shown the forbidden page", async ({ page }) => {
    await signIn(page, "fede");
    await expect(page.getByRole("heading", { name: "Access denied" })).toBeVisible();
  });
});

test("someone who is not an Owner, asking for the workspace's settings, is sent to their own", async ({ page }) => {
  await page.goto("/organization/settings/general");
  await expect(page).toHaveURL(/\/settings\/preferences$/);
});

test("a member tests a seeded connection, and is shown why they may not delete it", async ({ page, env }) => {
  const read = async () => (await api(page).GET("/v1/connections/{name}", { params: { path: { name: SEEDED } } })).data!;
  const before = await read();
  expect(before.owner.id).toBe("workspace");
  expect(before.can).toEqual({ use: true, operate: true, manage: false });

  const menu = await (await ConnectionsPage.open(page, env)).actions(SEEDED);
  expect(await menu.offered("Test")).toEqual({ enabled: true, reason: "" });
  const remove = await menu.offered("Delete");
  expect(remove.enabled).toBe(false);
  expect(remove.reason).toMatch(/workspace owns this connection: only a workspace owner can change it/);

  await menu.choose("Test");
  await expect(page.getByText(/^Validation (passed|failed)$/)).toBeVisible();
  // Testing operates the connection: the report names who asked, and nobody updated it.
  const after = await read();
  expect(after.validation?.by?.name, "the report names the member").toBeTruthy();
  expect(after.updated_by ?? null).toEqual(before.updated_by ?? null);
});

test("a member runs a graph someone else owns once it is shared with them as Writer, without taking it", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(240_000);
  // Who this member is: the owner of a draft of their own.
  const draft = await createGraph(page, { draft: true, name: "e2e mine" });
  const me = (await api(page).GET("/v1/graphs/{id}", { params: { path: { id: draft } } })).data!.owner.id;
  // The workspace owner's graph, which this member reads by the workspace's default and no more.
  const owner = await browser.newContext({ storageState: ".auth/owner.json", baseURL });
  const ownerPage = await owner.newPage();
  const id = await createGraph(ownerPage, { name: "e2e someone else's" });
  const ownerId = (await api(ownerPage).GET("/v1/graphs/{id}", { params: { path: { id } } })).data!.owner.id;

  await page.goto(`/graphs/${id}`);
  // Reading it is not running it: Run is disabled.
  await expect(page.getByRole("button", { name: "Run", exact: true })).toBeDisabled();

  await api(ownerPage).PUT("/v1/graphs/{id}/grants/{sub}", {
    params: { path: { id, sub: me } },
    body: { role: "writer", name: "Bruno" },
  });
  await owner.close();

  await page.reload();
  await page.getByRole("button", { name: "Run", exact: true }).click();
  // A run watched to its end opens what it wrote.
  await expect(page).toHaveURL(new RegExp(`/graphs/${id}/discover`), { timeout: 180_000 });
  const ran = (await api(page).GET("/v1/graphs/{id}", { params: { path: { id } } })).data!;
  expect(ran.owner.id, "running it does not take it").toBe(ownerId);
  expect(ran.runner?.id).toBe(me);
});
