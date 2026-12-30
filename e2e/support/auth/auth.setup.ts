import { mkdirSync } from "node:fs";
import { test as setup } from "@playwright/test";

import { signIn } from "./sign-in";

/** Sign in once per role and keep the session cookie for the scenarios: acme's seed accounts
 * (kanzo-ui services/auth/seed). The editor is the scenarios' default; it creates, as they do. */
const ACCOUNTS = { admin: "ana", editor: "bruno", reader: "eva" } as const;

for (const [role, username] of Object.entries(ACCOUNTS)) {
  setup(`sign in as the ${role}`, async ({ page }) => {
    mkdirSync(".auth", { recursive: true });
    await signIn(page, username);
    await page.context().storageState({ path: `.auth/${role}.json` });
  });
}
