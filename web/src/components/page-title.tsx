import type { ReactNode } from "react";
import {
  SectionActions,
  SectionDescription,
  SectionHeader,
  SectionIcon,
  SectionTitle,
  SectionTitleGroup,
} from "@kanzo-tech/ui";

/**
 * A page's title, the one shape every screen's has: kanzo-ui's section header at the page's scale,
 * the heading, a line under it, an icon before it when the page has one and actions at its end. The
 * Settings pages, the screens that make something and the screens that say it was made all draw it,
 * so moving between them moves nothing. A page whose title carries more (a graph's badges, a
 * location's) composes the same parts at the same scale.
 */
export function PageTitle({
  title,
  description,
  icon,
  actions,
}: {
  title: ReactNode;
  description: ReactNode;
  icon?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <SectionHeader scale="page">
      {icon && <SectionIcon>{icon}</SectionIcon>}
      <SectionTitleGroup>
        <SectionTitle level={1} scale="page">
          {title}
        </SectionTitle>
        <SectionDescription>{description}</SectionDescription>
      </SectionTitleGroup>
      {actions && <SectionActions>{actions}</SectionActions>}
    </SectionHeader>
  );
}
