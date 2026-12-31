import { expect, test as setup } from "@playwright/test";

import { api, LOCATIONS } from "./api";

/*
 * Its own setup, after the sign-in's, so the demos can do without it: a demo records a person's
 * keasy, whose locations are Demos, Uploads and Sinks and none of the suite's (Ángel, 2026-12-30).
 * *What would reverse it:* a demo that reads a fixture.
 */

/**
 * The suite's external locations over its fixtures, created by the Owner (only an Owner creates
 * one). Each gives the workspace's Members READ FILES as it is made, so the member reads them.
 */
setup("create the suite's external locations", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ storageState: ".auth/owner.json", baseURL });
  const page = await context.newPage();
  for (const location of LOCATIONS) {
    // 409: a previous run created it.
    const status = await api(page)
      .POST("/v1/external-locations", { body: location })
      .then(() => 201, (refused: { status?: number; message?: string }) => refused.status);
    expect([201, 409], location.name).toContain(status);
  }
  await context.close();
});
