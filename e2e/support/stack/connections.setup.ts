import { expect, test as setup } from "@playwright/test";

import { api, CONNECTIONS } from "./api";

/*
 * Its own setup, after the sign-in's, so the demos can do without it: a demo records a person's
 * keasy, whose connections are Demos, Uploads and Sinks and none of the suite's (Ángel, 2026-12-30).
 * *What would reverse it:* a demo that reads a fixture.
 */

/** The suite's connections over its fixtures, declared by the editor (creating needs one). */
setup("declare the suite's connections", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ storageState: ".auth/editor.json", baseURL });
  const page = await context.newPage();
  for (const connection of CONNECTIONS) {
    // 409: a previous run declared it.
    const status = await api(page)
      .POST("/v1/connections", { body: connection })
      .then(() => 201, (refused: { status?: number; message?: string }) => refused.status);
    expect([201, 409], connection.name).toContain(status);
  }
  await context.close();
});
