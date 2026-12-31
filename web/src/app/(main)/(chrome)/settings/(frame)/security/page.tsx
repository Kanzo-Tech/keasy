import { ExternalLink, KeyRound, MonitorSmartphone } from "lucide-react";
import {
  Avatar,
  AvatarFallback,
  Button,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@kanzo-tech/ui";
import { type AccountPage, accountUrl } from "@kanzo-tech/auth";
import { auth, issuer } from "@/lib/auth/server";
import { SettingsBlock, SettingsPage } from "@/components/settings-frame";
import { initials } from "@/lib/ui/format";

// Keasy keeps no password and no session list of its own: each row opens the page of Keycloak's
// account console that does the thing, in a new tab.
const SIGN_IN: { page: AccountPage; title: string; description: string; action: string; icon: typeof KeyRound }[] = [
  {
    page: "account-security/signing-in",
    title: "Password and two-factor",
    description: "Change your password, or set up an authenticator app as a second step when you sign in.",
    action: "Signing in",
    icon: KeyRound,
  },
  {
    page: "account-security/device-activity",
    title: "Devices and sessions",
    description: "See where you are signed in, and sign out of the devices you no longer use.",
    action: "Device activity",
    icon: MonitorSmartphone,
  },
];

function ConsoleLink({ page, children }: { page: AccountPage; children: React.ReactNode }) {
  return (
    <Button asChild size="sm" variant="outline">
      <a href={accountUrl(issuer(), page)} rel="noopener noreferrer" target="_blank">
        {children}
        <ExternalLink />
      </a>
    </Button>
  );
}

export default async function SecuritySettingsPage() {
  const user = (await auth.session())?.user;
  const name = user?.name ?? user?.username ?? user?.email ?? "";

  return (
    <SettingsPage description="How you sign in to keasy, and where." title="Security">
      <SettingsBlock
        description="The identity you sign in to keasy with. Your identity provider keeps it, not keasy."
        title="Account"
      >
        <Item variant="outline">
          <ItemMedia>
            <Avatar>
              <AvatarFallback>{initials(name)}</AvatarFallback>
            </Avatar>
          </ItemMedia>
          <ItemContent>
            <ItemTitle>{name}</ItemTitle>
            {user?.email && user.email !== name ? <ItemDescription>{user.email}</ItemDescription> : null}
          </ItemContent>
          <ItemActions>
            <ConsoleLink page="">Personal info</ConsoleLink>
          </ItemActions>
        </Item>
      </SettingsBlock>
      <SettingsBlock
        description="Managed in your identity provider's account console. Each opens it in a new tab."
        title="Sign-in and sessions"
      >
        <ItemGroup className="gap-2">
          {SIGN_IN.map((row) => (
            <Item key={row.page} variant="outline">
              <ItemMedia variant="icon">
                <row.icon />
              </ItemMedia>
              <ItemContent>
                <ItemTitle>{row.title}</ItemTitle>
                <ItemDescription>{row.description}</ItemDescription>
              </ItemContent>
              <ItemActions>
                <ConsoleLink page={row.page}>{row.action}</ConsoleLink>
              </ItemActions>
            </Item>
          ))}
        </ItemGroup>
      </SettingsBlock>
    </SettingsPage>
  );
}
