import { SettingsFrame } from "@/components/settings-frame";

/** Your own settings: they follow you to every workspace (#230). */
export default function PersonalSettingsLayout({ children }: { children: React.ReactNode }) {
  return <SettingsFrame context="personal">{children}</SettingsFrame>;
}
