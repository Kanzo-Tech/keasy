import { redirect } from "next/navigation";
import { can } from "@kanzo-tech/auth";
import { auth } from "@/lib/auth/server";
import { settingsHome } from "@/lib/settings";

/**
 * The workspace's settings, and the screens that add to them, are its Owners'. A Member has none
 * here (the design's *Roles*), so one who follows a link lands on their own. The server refuses
 * every write on its own; this only decides what to draw.
 */
export default async function WorkspaceSettingsLayout({ children }: { children: React.ReactNode }) {
  if (!can(await auth.session({ required: true }), "owner")) redirect(settingsHome("personal"));
  return children;
}
