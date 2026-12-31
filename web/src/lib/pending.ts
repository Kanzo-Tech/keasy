/**
 * What Settings shows until the API has it: rows in the shape each route's draft contract gives,
 * so a screen changes its source and nothing else when the route lands. Each export names the issue
 * whose route replaces it; the screen reading it says so on the page (`PendingNote`), so nobody
 * mistakes these rows for their workspace's. **Delete this file when the last one lands** — it is
 * not a mock layer and nothing should grow it.
 */

/** Personal models, sealed with the person's own key (#230, #237). */
export interface PersonalModel {
  id: string;
  name: string;
  provider: "anthropic" | "openai" | "local";
  models: string[];
  created_at: string;
}

export const PERSONAL_MODELS: PersonalModel[] = [
  { id: "mine", name: "My Claude", provider: "anthropic", models: ["claude-opus-5-6"], created_at: "2026-12-20T09:00:00Z" },
];
