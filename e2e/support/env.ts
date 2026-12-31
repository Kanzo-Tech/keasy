import { test as base } from "@playwright/test";
import { playwright, type HarnessEnvironment } from "@kanzo-tech/testing";

import { enterPassword, enterUsername } from "./auth/sign-in";

/** The account behind each saved session (`auth.setup.ts`), by its file. */
const ACCOUNT_OF: Record<string, string> = { "owner.json": "ana", "member.json": "bruno" };

/**
 * The fixture every suite builds on: `env`, the `@kanzo-tech/testing` environment over the test's
 * page. Made in a fixture so it is there **before** the test's first navigation: `playwright(page)`
 * installs the test hook with `addInitScript`, and a chart or a graph canvas registers with it while
 * it mounts — a page loaded first would have mounted without it, and a brush or a lasso on it fails
 * with "not registered with the test hook".
 *
 * `harnessTimeout` is how long a harness waits for a state before it fails. The library's 10 s is a
 * component's; a view over the SNB seed's 74K-row join, or rudof over 3,218 airports, takes longer,
 * so the smoke and the demos raise it with `test.use`.
 *
 * `session`, before every test that starts from a saved session: one request through the edge on
 * the context's request client, which a navigation cannot cancel. The edge renews a session a
 * minute old on the first request it sees (`OAUTH2_PROXY_COOKIE_REFRESH: 1m`), and Keycloak rotates
 * the refresh token on every use and revokes the chain on a reuse (kanzo-ui's realm.tf,
 * `refresh_token_max_reuse = 0`). A renewal riding on a page's request that a navigation cancels has
 * spent the token at Keycloak without the edge keeping the new one; the edge's retry reuses it, the
 * session is gone, and every later test on that file fails with a 401 (run bbae0512: refresh at
 * 15:23:32 "context canceled", then `invalid_grant` 2 s later, 14 tests down). So the renewal happens
 * here, and a session already lost is signed in again on this test's context — through Keycloak's
 * own session when it still holds, so with no form. It cannot stop a renewal that falls due inside a
 * test longer than a minute: that one is still the page's.
 * *What would reverse it:* keasy built against the kanzo-ui release whose realm no longer rotates
 * refresh tokens (kanzo-ui#391): a renewal a navigation cancels is then tried again with the same
 * token, and Keycloak answers it. Delete this fixture with that bump.
 */
export const test = base.extend<{ env: HarnessEnvironment; harnessTimeout: number; session: void }>({
  harnessTimeout: [15_000, { option: true }],
  env: async ({ page, harnessTimeout }, use) => {
    await use(await playwright(page, { timeout: harnessTimeout }));
  },
  session: [
    async ({ page, storageState }, use) => {
      const account = typeof storageState === "string" ? ACCOUNT_OF[storageState.split("/").pop() ?? ""] : undefined;
      if (account) {
        const answer = await page.request.get("/api/v1/version", { maxRedirects: 0 });
        if (answer.status() === 401) {
          await page.goto("/");
          if (!/acme\.localhost:3000\/?$/.test(page.url())) {
            await enterUsername(page, account);
            await enterPassword(page);
            await page.waitForURL(/acme\.localhost:3000\/?$/, { timeout: 30_000 });
          }
          await page.goto("about:blank");
        }
      }
      await use();
    },
    { auto: true },
  ],
});

export { expect } from "@playwright/test";
