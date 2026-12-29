import { readFileSync } from "node:fs";

import { expect, test } from "../support/fixtures";
import { scriptModel } from "../support/model";

import { api, createGraph, expectRefusal, MISSING, SHOP } from "../support/stack/api";
import { expectProblem } from "../support/stack/problem";

test("06 a 500 on the graph is shown as its code, and the poll stops", async ({ page }) => {
  // Running, with no tab running it, so the page polls it; the first read is real, the rest fail.
  const id = await createGraph(page);
  await api(page).POST("/v1/graphs/{id}/run", { params: { path: { id } } });
  let asked = 0;
  await page.route(`**/api/v1/graphs/${id}`, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    asked++;
    if (asked === 1) return route.fallback();
    await route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ code: "server/internal", title: "The server failed", detail: "injected", data: {} }),
    });
  });
  await page.goto(`/graphs/${id}`);
  await expectProblem(page, "server/internal", { within: 10_000 });
  const after = asked;
  // eslint-disable-next-line playwright/no-wait-for-timeout -- 06 measures that nothing happens over a window: no poll after the failure
  await page.waitForTimeout(7_000);
  expect(asked, "no poll after the failure").toBe(after);
});

test("18 a run too large for the browser is shown as run/over-budget", async ({ page }) => {
  // A real 2 GB run is not something to put in CI: the graph is failed with the problem the runner
  // stores for one, and what is forced is that the stored problem reaches the screen whole.
  const id = await createGraph(page);
  await api(page).POST("/v1/graphs/{id}/run", { params: { path: { id } } });
  const problem = {
    code: "run/over-budget",
    title: "Over budget",
    detail: "the join asked for 3 GB",
    severity: "error",
    data: { budget: 2_147_483_648, consumer: "join", requested: 3_221_225_472, reserved: 0 },
  };
  await api(page).POST("/v1/graphs/{id}/status", { params: { path: { id } }, body: { status: "failed", problem } });
  await page.goto(`/graphs/${id}`);
  await expectProblem(page, "run/over-budget", { within: 10_000 });
});

test("19 a tab closed mid-run ends the graph as graph/abandoned, and it can be deleted", async ({ page, context }) => {
  test.setTimeout(240_000);
  const id = await createGraph(page, { name: "e2e abandoned" });
  const runner = await context.newPage();
  // The run's reads of the bucket never answer, so it is still running when its tab closes.
  await runner.route(/s3\.localhost/, () => {});
  await runner.goto(`/graphs/${id}`);
  await runner.getByRole("button", { name: "Run", exact: true }).click();
  await expect
    .poll(async () => (await api(page).GET("/v1/graphs/{id}", { params: { path: { id } } })).data!.status, { timeout: 60_000 })
    .toBe("running");
  await runner.close();

  // Every read sweeps; the lease is 60 s from the last heartbeat.
  await expect
    .poll(async () => (await api(page).GET("/v1/graphs/{id}", { params: { path: { id } } })).data!.status, {
      timeout: 120_000,
      intervals: [5_000],
    })
    .toBe("failed");
  await page.goto(`/graphs/${id}`);
  await expectProblem(page, "graph/abandoned");
  await api(page).DELETE("/v1/graphs/{id}", { params: { path: { id } } });
});

test("20 deleting a running graph is refused as graph/still-running", async ({ page }) => {
  // The graphs list offers no Delete for a running graph, so the refusal is asked of the API, through
  // the edge and the web, as the page would ask it.
  const id = await createGraph(page);
  await api(page).POST("/v1/graphs/{id}/run", { params: { path: { id } } });
  await expectRefusal(api(page).DELETE("/v1/graphs/{id}", { params: { path: { id } } }), 409, "graph/still-running");
});

test("22 a draft that does not exist opens as graph/not-found, and nothing saves into it", async ({ page }) => {
  let saves = 0;
  await page.route(`**/api/v1/graphs/${MISSING}`, (route) => {
    if (route.request().method() === "PATCH") saves++;
    return route.fallback();
  });
  await page.goto(`/graphs/new?draft=${MISSING}`);
  await expectProblem(page, "graph/not-found", { within: 10_000 });
  // eslint-disable-next-line playwright/no-wait-for-timeout -- 22 measures that nothing happens over a window: nothing saved into a missing draft
  await page.waitForTimeout(3_000);
  expect(saves).toBe(0);
});

test("a conversation that is gone opens as not found, and New graph opens a clean one", async ({ page }) => {
  // A link kept from before the workspace was seeded again: no such conversation.
  await page.goto(`/graphs/new?conversation=${MISSING}`);
  await expect(page.getByRole("heading", { name: "Conversation not found" })).toBeVisible();
  await page.getByRole("main").getByRole("link", { name: "New graph" }).click();
  await expect(page).toHaveURL(/\/graphs\/new$/);
  await expect(page.getByRole("heading", { name: "What would you like to explore?" })).toBeVisible();
});

test("New graph opens on the Assistant alone, and writing the program yourself opens the editor beside it", async ({ page }) => {
  await page.goto("/graphs/new");
  await expect(page.getByRole("heading", { name: "What would you like to explore?" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Build graph", exact: true })).toBeHidden();
  await page.getByRole("button", { name: "write the program yourself" }).click();
  await expect(page.getByRole("button", { name: "Build graph", exact: true })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Assistant" })).toBeVisible();
});

test("the Assistant's program reaches the editor, and its + starts a new conversation over it", async ({ page }) => {
  const program = readFileSync(new URL("../../infra/dev/examples/bikeshare/mapping.fossil", import.meta.url), "utf8");
  await scriptModel(page, {
    turns: [
      { once: true, reply: { tool: "write", input: { program } } },
      { once: true, reply: { text: "I mapped the stations and the rides between them." } },
    ],
  });
  await page.goto("/graphs/new");
  const assistant = page.getByRole("complementary", { name: "Assistant" });
  await assistant.getByRole("button", { name: "New York by bike" }).click();
  await expect(assistant.getByText("I mapped the stations and the rides between them.")).toBeVisible({ timeout: 60_000 });
  await expect(assistant.getByText("Checked", { exact: true })).toBeVisible();
  // What the Assistant said it wrote is what the editor holds, once kept.
  await page.getByRole("button", { name: "Keep all" }).click();
  const editor = page.getByRole("main").locator(".cm-content").first();
  const first = program.split("\n").find((line) => line.trim() !== "")!;
  await expect(editor).toContainText(first.trim());
  // The + is pressable in the screen itself, and starts over with the program kept.
  await page.getByRole("button", { name: "New conversation" }).click();
  await expect(assistant.getByRole("button", { name: "New York by bike" })).toBeVisible();
  await expect(assistant.getByText("I mapped the stations and the rides between them.")).toBeHidden();
  await expect(editor).toContainText(first.trim());
});

test("a field no file has is an error in the editor once the files' columns are read, typed by hand, and Build waits for it", async ({ page }) => {
  // Ángel's case (2026-12-29): the columns arrived after the last keystroke, the linter was not asked
  // again, and the bar said Valid over `People.id`.
  const wrong = SHOP.replace("Person(People.person_id)", "Person(People.id)");
  await page.goto("/graphs/new");
  await page.getByRole("button", { name: "write the program yourself" }).click();
  await page.getByRole("main").locator(".cm-content").first().click();
  await page.keyboard.insertText(wrong);
  const footer = page.locator('[data-slot="shell-footer"]');
  await expect(footer.getByText("1 error")).toBeVisible({ timeout: 30_000 });
  await expect(footer.getByText("Valid", { exact: true })).toBeHidden();
  await expect(page.getByRole("button", { name: "Build graph", exact: true })).toBeDisabled();
  await footer.getByText("1 error").click();
  await expect(page.getByText("`id` is not a field of `People`")).toBeVisible();
});
