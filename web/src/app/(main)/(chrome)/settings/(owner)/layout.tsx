import { requireRole } from "@/lib/auth/server";

// The workspace's storage, its AI and its members are an owner's.
export default async function OwnerSettingsLayout({ children }: { children: React.ReactNode }) {
  await requireRole("owner", "/settings/preferences");
  return children;
}
