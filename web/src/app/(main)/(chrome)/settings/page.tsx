import { redirect } from "next/navigation";
import { settingsHome } from "@/lib/settings";

export default function SettingsPage() {
  redirect(settingsHome("personal"));
}
