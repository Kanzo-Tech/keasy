import type { Schemas } from "@/lib/api/client";

/**
 * What Settings shows until the API has it: rows in the shape each route's draft contract gives,
 * so a screen changes its source and nothing else when the route lands. Each export names the issue
 * whose route replaces it; the screen reading it says so on the page (`PendingNote`), so nobody
 * mistakes these rows for their workspace's. **Delete this file when the last one lands** — it is
 * not a mock layer and nothing should grow it.
 */

type Actor = Schemas["Actor"];
const ana: Actor = { id: "ana", name: "Ana García" };
const bruno: Actor = { id: "bruno", name: "Bruno Díaz" };

/** `GET /v1/workspace`'s settings (#225, #227, #232; the roles thread's contract). */
export interface WorkspaceSettings {
  default_graph_access: "none" | "reader" | "writer";
  members_create_graphs: boolean;
  outside_collaborators: boolean;
  personal_ai: boolean;
}

export interface Workspace {
  id: string;
  alias: string;
  name: string;
  role: "owner" | "member";
  settings: WorkspaceSettings;
  can: { manage: boolean };
}

export const WORKSPACE: Workspace = {
  id: "acme",
  alias: "acme",
  name: "Acme",
  role: "owner",
  settings: { default_graph_access: "reader", members_create_graphs: true, outside_collaborators: true, personal_ai: true },
  can: { manage: true },
};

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

/** `GET /v1/graphs/{id}/access` (#224, #226, #227; the roles thread's contract). */
export interface AccessEntry {
  principal: { id: string; name: string; email?: string };
  role: "writer" | "reader";
  because: "owner" | "workspace_owner" | "default" | "grant";
  external: boolean;
}

export const ACCESS: AccessEntry[] = [
  { principal: { id: "members", name: "Everyone in the workspace", email: "Members, by default" }, role: "reader", because: "default", external: false },
  { principal: { id: "ana", name: "Ana García", email: "ana@acme.com" }, role: "writer", because: "workspace_owner", external: false },
  { principal: { id: "bruno", name: "Bruno Díaz", email: "bruno@acme.com" }, role: "writer", because: "workspace_owner", external: false },
  { principal: { id: "carla", name: "Carla Ruiz", email: "carla@acme.com" }, role: "writer", because: "owner", external: false },
  { principal: { id: "david", name: "David León", email: "david@acme.com" }, role: "writer", because: "grant", external: false },
  { principal: { id: "laura", name: "Laura Vidal", email: "laura@partner.org" }, role: "reader", because: "grant", external: true },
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

/** `GET /v1/credentials` (the storage thread's contract): a cloud identity, no path and no key. */
export interface Credential {
  name: string;
  cloud: "aws" | "azure" | "gcp";
  aws?: { role_arn: string; external_id: string };
  azure?: { tenant_id: string; client_id: string };
  gcp?: { service_account: string };
  used_by: number;
  validation: "passed" | "failed";
  created_by: Actor;
  created_at: string;
}

export const CREDENTIALS: Credential[] = [
  { name: "acme-aws", cloud: "aws", aws: { role_arn: "arn:aws:iam::123456789012:role/keasy-acme", external_id: "acme-7Q2f9" }, used_by: 3, validation: "passed", created_by: ana, created_at: "2026-09-01T09:00:00Z" },
  { name: "acme-azure", cloud: "azure", azure: { tenant_id: "8f2c1a7e-0b1d-4b1d-9c3e-2f6a8d4b1d00", client_id: "7f3c9d20-4e5a-41b2-8c7d-0a9be21ae21a" }, used_by: 1, validation: "failed", created_by: bruno, created_at: "2026-12-10T09:00:00Z" },
  { name: "acme-gcp", cloud: "gcp", gcp: { service_account: "keasy@acme-data.iam.gserviceaccount.com" }, used_by: 0, validation: "passed", created_by: ana, created_at: "2026-12-20T09:00:00Z" },
];

/** `GET /v1/storage-identity`: who keasy is in each cloud, for a trust policy. */
export const STORAGE_IDENTITY = {
  aws: { principal_arn: "arn:aws:iam::999900001111:role/keasy-storage" },
  azure: { issuer: "https://id.keasy.app", subject: "workspace:acme", audience: "api://AzureADTokenExchange" },
  gcp: { service_account: "keasy-storage@keasy-prod.iam.gserviceaccount.com" },
};

/** `GET /v1/managed-storage`, and the read-and-write external locations it may name. */
export const MANAGED_STORAGE = { external_location: "acme-keasy", path: "graphs/", url: "s3://acme-lake/keasy/graphs/" };
export const WRITABLE_LOCATIONS = [{ name: "acme-keasy", url: "s3://acme-lake/keasy/" }];

