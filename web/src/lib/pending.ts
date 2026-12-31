/**
 * What Settings shows until the API has it: rows in the shape each route's draft contract gives,
 * so a screen changes its source and nothing else when the route lands. Each export names the issue
 * whose route replaces it; the screen reading it says so on the page (`PendingNote`), so nobody
 * mistakes these rows for their workspace's. **Delete this file when the last one lands** — it is
 * not a mock layer and nothing should grow it.
 */

/**
 * The members API of `services/auth` (#223, #239), `/api/organization/…`: `GET /members` and
 * `GET /invitations` (a resend answers a new invitation under a new id, which replaces the row); the people outside a graph was shared with are keasy's grants, named by
 * `GET /people?id=`. Keycloak keeps neither who added a member nor when, so there is no such column.
 */
export interface Member {
  id: string;
  email: string;
  name: string;
  /** `["owner"]`, `["member"]`, or none for someone outside who holds a grant. */
  roles: ("owner" | "member")[];
  /** What they hold on graphs, as one line: keasy's, from its grants and the workspace default. */
  graphs: string;
}

export interface Invitation {
  id: string;
  email: string;
  role: "owner" | "member";
  /** Epoch milliseconds. */
  sentAt: number;
  expiresAt: number;
  status: "PENDING" | "EXPIRED";
}

export const MEMBERS: Member[] = [
  { id: "ana", name: "Ana García", email: "ana@acme.com", roles: ["owner"], graphs: "Every graph" },
  { id: "bruno", name: "Bruno Díaz", email: "bruno@acme.com", roles: ["owner"], graphs: "Every graph" },
  { id: "carla", name: "Carla Ruiz", email: "carla@acme.com", roles: ["member"], graphs: "Reader by default · Writer on 4" },
  { id: "david", name: "David León", email: "david@acme.com", roles: ["member"], graphs: "Reader by default · Writer on 2" },
  { id: "laura", name: "Laura Vidal", email: "laura@partner.org", roles: [], graphs: "Reader on Quijote" },
  { id: "marc", name: "Marc Soler", email: "marc@auditor.eu", roles: [], graphs: "Reader on Supply chain" },
];

export const INVITATIONS: Invitation[] = [
  { id: "inv-1", email: "elena@acme.com", role: "member", sentAt: Date.UTC(2026, 11, 29, 9), expiresAt: Date.UTC(2027, 0, 5, 9), status: "PENDING" },
];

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
