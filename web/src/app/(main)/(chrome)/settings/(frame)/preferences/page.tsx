import { Pref, SectionBody, SectionRoot } from "@kanzo-tech/ui";
import { SettingsBlock, SettingsTitle } from "@/components/settings-frame";

// Each control is wired straight to `KanzoThemeProvider`: no keasy state, no round trip. Radius and
// typefaces are the theme's, so there is nothing to choose for them here. The graph's own settings
// are not here either: they are in Discovery's Settings panel, beside the canvas they change.
// Text size comes first: it is what decides whether everything under it reads at all, and the
// specimen cards show it at once, while the theme is the larger and the more a matter of taste.
export default function PreferencesPage() {
  return (
    <SectionRoot>
      <SettingsTitle description="How keasy looks on this device." title="Preferences" />
      <SectionBody className="gap-8" scale="page">
        <SettingsBlock
          description="How large the text is, and with it everything measured against it."
          title="Text size"
        >
          <Pref name="theme.density" />
        </SettingsBlock>
        <SettingsBlock description="The light and the dark theme, and which one is worn." title="Appearance">
          <Pref name="theme.appearance" />
        </SettingsBlock>
      </SectionBody>
    </SectionRoot>
  );
}
