import { SettingsFrame } from "@/components/settings-frame";

/** The workspace's settings, in Settings' frame; the screens that add something leave it for the width. */
export default function WorkspaceSettingsFrame({ children }: { children: React.ReactNode }) {
  return <SettingsFrame context="workspace">{children}</SettingsFrame>;
}
