import { apiError } from "@keasy/api";
import { Problem } from "@kanzo-tech/shared";
import { queryOptions } from "@tanstack/react-query";

import { deadlineFetch } from "@/lib/deadline";
import type { Role } from "@/lib/auth/roles";

/**
 * The workspace's members, their roles and its invitations: kanzo-ui's members API
 * (`services/auth/members`), in front of Keycloak's admin API, never keasy's server — which keeps
 * no members (the design's *Un server fino*). The web's forwarder mounts it at `/api/organization`
 * for the host's organization (`lib/auth/server.ts`), with the person's token as the bearer.
 * Its failures are the shared registry's problems (`members/*`), thrown as `Problem`s like the
 * keasy API's, so a page draws them the same way. `id` is the person's `sub`; times are epoch ms.
 *
 * *What would reverse it:* the members API publishing an OpenAPI document — then it is a typed
 * client like `@keasy/api`, and these shapes are generated rather than written here.
 */

const BASE = "/api/organization";

export interface Member {
  id: string;
  email: string;
  name: string;
  username: string;
  enabled: boolean;
  /** The application's roles: keasy's `owner` or `member`. */
  roles: string[];
}

export interface Invitation {
  id: string;
  email: string;
  firstName?: string;
  lastName?: string;
  role: string;
  sentAt: number;
  expiresAt: number;
  status: string;
}

/** Someone with an account, found by address or id; `member`: in this organization. */
export interface Person {
  id: string;
  email: string;
  name: string;
  username: string;
  enabled: boolean;
  member: boolean;
}

const silent = (ms: number) =>
  new Problem("server/silent", `Nothing came back for ${ms / 1000} s.`, { after: ms }, { title: "The members service did not answer in time" });
const send = deadlineFetch(silent);

async function call<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {};
  const response = await send(`${BASE}${path}`, {
    ...rest,
    ...(json === undefined ? {} : { body: JSON.stringify(json), headers: { "content-type": "application/json" } }),
  });
  if (!response.ok) throw await apiError(response);
  return (response.status === 204 ? undefined : await response.json()) as T;
}

/** The members, every one: a workspace is people a team knows, so one page of 500 holds it. */
export const membersQuery = queryOptions({
  queryKey: ["members", "members"],
  queryFn: ({ signal }) => call<{ members: Member[]; total: number }>("/members?max=500", { signal }).then((r) => r.members),
});

/** The invitations not yet accepted: a manager's (keasy's Owner) to read. */
export const invitationsQuery = queryOptions({
  queryKey: ["members", "invitations"],
  queryFn: ({ signal }) => call<{ invitations: Invitation[] }>("/invitations", { signal }).then((r) => r.invitations),
});

export const members = {
  setRole: (id: string, role: Role) => call<void>(`/members/${encodeURIComponent(id)}/role`, { method: "PUT", json: { role } }),
  remove: (id: string) => call<void>(`/members/${encodeURIComponent(id)}`, { method: "DELETE" }),
  invite: (email: string, role: Role) => call<Invitation>("/invitations", { method: "POST", json: { email, role } }),
  /** Keycloak replaces the invitation, under a new id, which replaces the row. */
  resend: (id: string) => call<Invitation>(`/invitations/${encodeURIComponent(id)}/resend`, { method: "POST" }),
  revoke: (id: string) => call<void>(`/invitations/${encodeURIComponent(id)}`, { method: "DELETE" }),
  /**
   * The person an address names, made when it names nobody: `POST /people` answers the account,
   * found (200) or new and emailed Keycloak's link to finish it (201). What a grant needs — their
   * `sub` — for a member and an outsider alike.
   */
  person: (email: string) => call<Person>("/people", { method: "POST", json: { email } }),
};

/** The member's role as a person reads it: Owner, else Member. */
export function roleOf(member: Pick<Member, "roles">): Role {
  return member.roles.includes("owner") ? "owner" : "member";
}
