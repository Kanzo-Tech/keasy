import { expect, test } from "../support/fixtures";

import { enterPassword, enterUsername } from "../support/auth/sign-in";
import { SOURCE } from "../support/stack/api";
import { restart, stop, up } from "../support/stack/compose";
import { expectProblem } from "../support/stack/problem";

test("08 with Keycloak down a web that cannot fetch the realm's keys lands on /auth/error naming the IdP", async ({ page }) => {
  test.setTimeout(600_000);
  // Signing in is the edge's (oauth2-proxy). What keasy owns is verifying the token the edge
  // forwards, against the realm's keys: a web that has never fetched them, started while Keycloak is
  // down, cannot, and says so by its code rather than by an error page or a sign-in loop.
  // A page first, so the edge holds a token renewed within the last minute: it renews no more until
  // that one lapses, and Keycloak is down from here.
  await page.goto("/");
  await page.getByRole("navigation", { name: "Platform" }).waitFor();
  // Off the app before the web restarts: its dev client reloads the page when its socket comes
  // back, and that reload would interrupt the navigation below.
  await page.goto("about:blank");
  stop("keycloak");
  try {
    restart("web");
    await page.goto("/");
    await expect(page).toHaveURL(/\/auth\/error\?code=/, { timeout: 60_000 });
    await expectProblem(page, "idp/unreachable", { within: 5_000 });
  } finally {
    up("keycloak");
  }
});

test.describe("an Owner's session", () => {
  test.use({ storageState: ".auth/owner.json" });

  test("10 a session that ended mid-way keeps the page, and the mutation goes through once signed in again", async ({ page }) => {
    // Testing a location is a mutation an Owner may make on its page.
    await page.goto(`/external-data/${encodeURIComponent(SOURCE)}`);
    await page.getByRole("button", { name: "Test" }).waitFor();
    // Every cookie gone, the edge's and Keycloak's: the edge answers the API 401, and the page stays
    // where it is with the mutation held (web/src/lib/api/session.ts) instead of loading again.
    await page.context().clearCookies();
    await page.getByRole("button", { name: "Test" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Your session has ended" })).toBeVisible({ timeout: 15_000 });
    await expect(page).toHaveURL(/\/external-data\//);
    // The sign-in is a tab of its own; Keycloak's session went with the cookies, so it asks.
    const opened = page.waitForEvent("popup");
    await page.getByRole("button", { name: "Sign in again" }).click();
    const popup = await opened;
    await expect(popup).toHaveURL(/localhost:8080/, { timeout: 15_000 });
    await enterUsername(popup, "ana");
    await enterPassword(popup);
    // Back: the tab closes itself, the notice goes, and the held mutation is sent and answers.
    await popup.waitForEvent("close", { timeout: 30_000 });
    await expect(page.getByText("Your session has ended")).toBeHidden({ timeout: 15_000 });
    await expect(page).toHaveURL(/\/external-data\//);
  });
});
