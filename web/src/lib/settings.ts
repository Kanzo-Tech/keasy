import { Building2, KeyRound, Paintbrush, ShieldCheck, Sparkles, Users, type LucideIcon } from "lucide-react";

/**
 * Settings, as GitHub has them: one Settings, two contexts — your personal account, and the
 * workspace you are in — chosen with *Switch settings context*, each with its own sidebar grouped by
 * subject. This table is the one place a section is declared: the sidebar, the routes the breadcrumbs
 * name and the context a path belongs to all read it.
 *
 * The contexts are the two layers of the design (Arquitectura de organizaciones, secretos y
 * settings, *Dos capas*): what is yours follows you to every workspace; what is the workspace's is
 * its Owners' to change. Only an Owner has a workspace context, so a Member is offered no switch.
 * The route says the context, as GitHub's does: `/settings/<section>` for you,
 * `/organization/settings/<section>` for the workspace in the subdomain.
 *
 * There is no *Secrets* section: a key lives with what uses it, as GitHub's *Secrets and variables*
 * sit under what consumes them, and today the only one is a model's. What would reverse it: a second
 * consumer of secrets, such as a database connection with a password.
 */
export type SettingsContext = "personal" | "workspace";

export interface SettingsSection {
  context: SettingsContext;
  /** The sidebar heading it sits under. */
  group: string;
  label: string;
  href: string;
  icon: LucideIcon;
}

export const PERSONAL_SETTINGS = "/settings";
export const WORKSPACE_SETTINGS = "/organization/settings";

export const SETTINGS: readonly SettingsSection[] = [
  { context: "personal", group: "Account", label: "Preferences", href: `${PERSONAL_SETTINGS}/preferences`, icon: Paintbrush },
  { context: "personal", group: "Account", label: "Security", href: `${PERSONAL_SETTINGS}/security`, icon: ShieldCheck },
  { context: "personal", group: "AI", label: "Models", href: `${PERSONAL_SETTINGS}/models`, icon: Sparkles },
  { context: "workspace", group: "Workspace", label: "General", href: `${WORKSPACE_SETTINGS}/general`, icon: Building2 },
  { context: "workspace", group: "Access", label: "Members", href: `${WORKSPACE_SETTINGS}/members`, icon: Users },
  { context: "workspace", group: "Access", label: "Permissions", href: `${WORKSPACE_SETTINGS}/permissions`, icon: ShieldCheck },
  { context: "workspace", group: "AI", label: "Models", href: `${WORKSPACE_SETTINGS}/models`, icon: Sparkles },
  { context: "workspace", group: "Security", label: "Credentials", href: `${WORKSPACE_SETTINGS}/credentials`, icon: KeyRound },
];

/** Where each context opens: its first section. */
export function settingsHome(context: SettingsContext): string {
  return SETTINGS.find((s) => s.context === context)!.href;
}

/** One context's sections under their headings, in the table's order. */
export function settingsGroups(context: SettingsContext): { heading: string; sections: SettingsSection[] }[] {
  const sections = SETTINGS.filter((s) => s.context === context);
  return [...new Set(sections.map((s) => s.group))].map((heading) => ({
    heading,
    sections: sections.filter((s) => s.group === heading),
  }));
}
