import type { Page } from "@playwright/test";

import { signIn } from "./auth/sign-in";
import { expect, test as base } from "./env";
import { api, BASE_URL, createGraph } from "./stack/api";

/** How long a client-side navigation may take: the dev stack compiles a route on its first visit. */
const NAVIGATION_MS = 60_000;

/**
 * A graph the browser has run to completion, so its graph opens in Discovery: the suite's shop, or
 * `script`, given `within` ms to run.
 */
export async function runToCompletion(
  page: Page,
  { name = "e2e graph", script, within = 180_000 }: { name?: string; script?: string; within?: number } = {},
): Promise<string> {
  const id = await createGraph(page, { name, script });
  await page.goto(`/graphs/${id}`);
  // Opening the page runs nothing: the run is asked for.
  await page.getByRole("button", { name: "Run", exact: true }).click();
  // Until the run ends, however it ends: a run that failed in its first second fails here with its
  // problem, rather than leaving Explore disabled for the whole of `within`.
  let ended: { status: string; problem?: unknown } | undefined;
  await expect
    .poll(
      async () => {
        const graph = (await api(page).GET("/v1/graphs/{id}", { params: { path: { id } } })).data!;
        if (["completed", "failed", "cancelled"].includes(graph.status)) ended = graph;
        return ended?.status;
      },
      { timeout: within, intervals: [1_000, 2_000, 5_000] },
    )
    .toBeDefined();
  expect(ended, `the run of "${name}" ended ${ended?.status}: ${JSON.stringify(ended?.problem)}`).toMatchObject({ status: "completed" });
  // A run watched to its end opens what it wrote. That is a navigation, and on the stack's `next dev`
  // the first one to Discover compiles its route: 12 s on CI's runner, past `expect`'s 10 s, with the
  // page already on its way (its RSC request sent the moment the run completed). Given the time a
  // navigation is given, not an assertion's; what would reverse it is a stack that serves the web
  // built, where the route is compiled before the suite starts.
  await expect(page).toHaveURL(new RegExp(`/graphs/${id}/discover`), { timeout: NAVIGATION_MS });
  return id;
}

/**
 * A graph's Discovery as its URL names it: the `view` in the main region and the dock's `panel`, or
 * `none` for the dock collapsed. Left out, each is the page's default: Graph, and Info beside it —
 * nothing beside a dashboard.
 */
export function discoverUrl(
  graphId: string,
  { view, panel }: { view?: "graph" | "dashboard"; panel?: "info" | "ask" | "settings" | "none" } = {},
): string {
  const query = new URLSearchParams();
  if (view) query.set("view", view);
  if (panel) query.set("panel", panel);
  return `/graphs/${graphId}/discover${query.size ? `?${query}` : ""}`;
}

export const test = base.extend<object, { builtGraph: string }>({
  builtGraph: [
    async ({ browser }, use) => {
      // Worker-scoped, so it signs in on a context of its own rather than a test's.
      const context = await browser.newContext({
        storageState: { cookies: [], origins: [] },
        baseURL: BASE_URL,
      });
      const page = await context.newPage();
      await signIn(page, "bruno");
      const id = await runToCompletion(page);
      await context.close();
      await use(id);
    },
    { scope: "worker" },
  ],
});

export { expect };
