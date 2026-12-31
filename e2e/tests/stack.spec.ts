import { expect, test } from "../support/fixtures";

import { api, createGraph } from "../support/stack/api";
import { stop, up, without } from "../support/stack/compose";
import { expectProblem } from "../support/stack/problem";

test("03 a storage service that accepts and never answers ends the run as store/silent", async ({ page, browser, baseURL }) => {
  test.setTimeout(300_000);
  const id = await createGraph(page, { name: "e2e silent store" });
  stop("storage");
  up("storage-silent");
  try {
    await page.goto(`/graphs/${id}`);
    await page.getByRole("button", { name: "Run", exact: true }).click();
    // The server gives the service 8 s; the run reports the failure it got.
    await expectProblem(page, "store/silent", { within: 40_000 });
  } finally {
    stop("storage-silent");
    up("storage");
  }
});

test("04 a store that refuses to vend ends the run as store/refused", async ({ page, browser, baseURL }) => {
  test.setTimeout(300_000);
  const id = await createGraph(page, { name: "e2e refused store" });
  await without(["s3"], async () => {
    await page.goto(`/graphs/${id}`);
    await page.getByRole("button", { name: "Run", exact: true }).click();
    await expectProblem(page, "store/refused", { within: 30_000 });
  });
});

test("05 with the API down every list shows a problem, not an empty state", async ({ page, browser, baseURL }) => {
  test.setTimeout(600_000);
  await without(["server"], async () => {
    for (const path of ["/graphs", "/connections", "/"]) {
      await page.goto(path);
      await expectProblem(page, "api/unreachable", { within: 35_000 });
    }
    const owner = await browser.newContext({ storageState: ".auth/owner.json", baseURL });
    const ownerPage = await owner.newPage();
    for (const path of ["/organization/settings/models"]) {
      await ownerPage.goto(path);
      await expectProblem(ownerPage, "api/unreachable", { within: 35_000 });
    }
    await owner.close();
  });
  // The server came back with no realm keys cached; its first fetch can miss and start the
  // re-fetch cooldown, refusing with auth/keys-unavailable for a while. The next scenario is not
  // about that, so wait until the API answers again.
  await expect
    .poll(async () => api(page).GET("/v1/connections").then(() => 200, (refused: { status?: number }) => refused.status), {
      timeout: 120_000,
      intervals: [5_000],
    })
    .toBe(200);
});

test("21 a file listing that fails is store/refused, not an empty folder", async ({ page, browser, baseURL }) => {
  test.setTimeout(300_000);
  await without(["s3"], async () => {
    // Import's Add from a connection lists every source's files.
    await page.goto("/graphs/new/import");
    await page.getByRole("button", { name: "Add from a connection" }).click();
    await expectProblem(page, "store/refused", { within: 30_000 });
  });
});
