import { requireRole } from "@/lib/auth/server";

// Creating a graph or a connection is a member's; a guest, who holds only what was shared with them,
// goes home.
export default async function MemberLayout({ children }: { children: React.ReactNode }) {
  await requireRole("member", "/");
  return children;
}
