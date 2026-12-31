import type { Schemas } from "@/lib/api/client";

/**
 * What the server says the caller may do to one object (docs/design/permissions.md): use it — read
 * a source's files in a graph —, operate it — test a connection, run a graph —, manage it — change,
 * rename, delete. The web draws what this says and never re-derives it from roles.
 */
export type Can = Schemas["Can"];

/** An object the server answers with what the caller may do to it. */
export interface Permitted {
  can: Can;
  owner: Schemas["Actor"];
  target?: { direction?: string };
  /** A graph's: the caller's access to it, the workspace's default or a grant. */
  access?: Schemas["GraphAccess"];
}

/**
 * Why `action` on `object` — a `noun` — is denied, or undefined when it is allowed. A denied action
 * is shown disabled with this, not hidden: the person learns who may, as the graph header says it.
 */
export function blocked(object: Permitted, action: keyof Can, noun: string): string | undefined {
  if (object.can[action]) return undefined;
  if (object.target?.direction === "sink") return "Only a workspace owner can test or change the sink";
  // A graph is run and changed by its Writers: never a role alone, but who it is shared with.
  if (object.access !== undefined && action !== "use") {
    return `Only its owner (${object.owner.name}), a workspace owner or someone it is shared with as Writer can change or run this ${noun}`;
  }
  if (action === "operate") return `Only a member can test this ${noun}`;
  if (action === "use") return `Only ${object.owner.name} or a workspace owner can use this ${noun}`;
  if (object.owner.id === "workspace") return `The workspace owns this ${noun}: only a workspace owner can change it`;
  return `Only its owner (${object.owner.name}) or a workspace owner can change this ${noun}`;
}
