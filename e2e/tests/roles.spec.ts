import type { Page } from "@playwright/test";

import { expect, test } from "../support/fixtures";

import { signIn } from "../support/auth/sign-in";
import { ExternalDataPage } from "../support/app";
import { api, createGraph } from "../support/stack/api";

/** A location the instance declares (infra/dev/bootstrap.json), read only: the workspace owns it, no person. */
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

/**
 * Every Settings page its sidebar offers renders on the server: a suspense query outside a boundary
 * fails there (its URL is relative, and the server has no origin to resolve it against) and answers
 * 500, which the browser then recovers from, so only the document's own status shows it. The pages
 * are the sidebar's links, not a list kept here.
 */
async function settingsRender(page: Page, from: string) {
  await page.goto(from);
  const links = page.getByRole("complementary", { name: "Settings" }).getByRole("link");
  await expect(links.first()).toBeVisible();
  const hrefs = await links.evaluateAll((all) => all.map((a) => a.getAttribute("href")!));
  for (const href of hrefs) expect((await page.request.get(href)).status(), href).toBe(200);
  return hrefs;
}

test("every Settings page renders on the server, for a member and an Owner", async ({ page, browser, baseURL }) => {
  expect(await settingsRender(page, "/settings/preferences")).toContain("/settings/models");
  const owner = await browser.newContext({ storageState: ".auth/owner.json", baseURL });
  const ownerPage = await owner.newPage();
  expect(await settingsRender(ownerPage, "/settings/preferences")).toContain("/settings/models");
  expect(await settingsRender(ownerPage, "/organization/settings/general")).toContain("/organization/settings/models");
  await owner.close();
});

test("a member is shown why they may not test or delete a seeded location; an Owner tests it", async ({ page, env, browser, baseURL }) => {
  const read = async (as = page) => (await api(as).GET("/v1/external-locations/{name}", { params: { path: { name: SEEDED } } })).data!;
  const before = await read();
  expect(before.owner.id).toBe("workspace");
  expect(before.can).toEqual({ read_files: true, write_files: false, manage: false });

  const menu = await (await ExternalDataPage.open(page, env)).actions(SEEDED);
  for (const action of ["Test", "Delete"]) {
    const offered = await menu.offered(action);
    expect(offered.enabled, action).toBe(false);
    expect(offered.reason).toMatch(/workspace owns this location: only a workspace owner can change it/);
  }

  const owner = await browser.newContext({ storageState: ".auth/owner.json", baseURL });
  const ownerPage = await owner.newPage();
  await api(ownerPage).POST("/v1/external-locations/{name}/test", { params: { path: { name: SEEDED } } });
  // Testing does not change the location: the report names who asked, and nobody updated it.
  const after = await read(ownerPage);
  expect(after.validation?.by?.name, "the report names the Owner").toBeTruthy();
  expect(after.updated_by ?? null).toEqual(before.updated_by ?? null);
  await owner.close();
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
