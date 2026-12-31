import { can, type Organization, type Session } from "@kanzo-tech/auth";

import type { Schemas } from "@keasy/api";

/**
 * The roles a workspace grants, and the one place this application reads them.
 *
 * A workspace serves one Keycloak Organization (`Branding.organization`), and the roles are the
 * ones held *inside* it: `member ⊂ owner`, declared as composite roles in the realm, so the token
 * carries the expanded set and an owner holds both. Nothing here ranks them. What a member may do
 * with one graph is that graph's access — the workspace's default, or a grant — which the server
 * answers per object (`can`), never a role.
 *
 * **What this decides is what to draw.** The resource server, validating the bearer token behind
 * `/v1`, is what refuses a request.
 */
export type Role = Schemas["Role"];

export const ROLE_LABEL: Record<Role, string> = { member: "Member", owner: "Owner" };

/** Most to least: the first held is the one a badge names. */
const BY_REACH: readonly Role[] = ["owner", "member"];

/** The widest role held in the current workspace, for a label only — never for a decision. */
export function displayRole(session: Session | null | undefined): Role | null {
  return BY_REACH.find((role) => can(session, role)) ?? null;
}

/** The organizations this person holds a role in: the workspaces they can switch to. */
export function switchable(session: Session | null | undefined): readonly Organization[] {
  return session?.organizations.filter((o) => o.roles.length > 0) ?? [];
}
