"use client";

import { useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import { ArrowLeftRight, Building2, Check, ChevronDown } from "lucide-react";
import {
  Avatar,
  AvatarFallback,
  Badge,
  Button,
  Command,
  CommandContent,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  createListCollection,
  isActivePath,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SectionActions,
  SectionBody,
  SectionDescription,
  SectionHeader,
  SectionRoot,
  SectionTitle,
  SectionTitleGroup,
  ShellAside,
  ShellBody,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@kanzo-tech/ui";
import { Link, useRouter } from "@kanzo-tech/navigation/next";
import { useSession } from "@kanzo-tech/auth";
import { useBranding } from "@/lib/branding-context";
import { type SettingsContext, settingsGroups, settingsHome } from "@/lib/settings";
import { initials } from "@/lib/ui/format";
import { workspaceUrl } from "@/lib/workspace-url";

const titleCase = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** One entry of the switch: you, or a workspace you belong to. */
interface Choice {
  value: string;
  label: string;
  detail: string;
  group: "You" | "Workspaces";
  /** A workspace you are only a Member of: listed, since you belong, but it has no settings for you. */
  disabled: boolean;
}

/**
 * GitHub's *Switch settings context*: you, then every workspace you belong to with your role in it,
 * searchable — kanzo-ui's `Command` in a `Popover`, composed as the palette composes it. Picking
 * yourself stays in this workspace (#230); picking another workspace goes to its subdomain, where its
 * settings live (#229). It switches context only: it creates nothing.
 */
function ContextSwitcher({ context }: { context: SettingsContext }) {
  const router = useRouter();
  const { session } = useSession();
  const branding = useBranding();
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const current = branding.organization;
  const me = session?.user.name ?? session?.user.email ?? "You";

  const choices = useMemo<Choice[]>(
    () => [
      { value: "", label: me, detail: "Personal", group: "You", disabled: false },
      ...(session?.organizations ?? [])
        .filter((o) => o.roles.length > 0)
        .map((o) => {
          const owner = o.roles.includes("owner");
          return {
            value: o.alias,
            label: o.alias === current ? branding.name : titleCase(o.alias),
            detail: owner ? "Owner" : "Member · no settings",
            group: "Workspaces" as const,
            disabled: !owner,
          };
        }),
    ],
    [me, session, current, branding.name],
  );
  const found = choices.filter((c) => c.label.toLowerCase().includes(text.trim().toLowerCase()));
  const collection = useMemo(
    () => createListCollection({ items: found, groupBy: (c) => c.group, isItemDisabled: (c) => c.disabled }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `found` is new each render; what it holds is `choices` and `text`
    [choices, text],
  );
  const selected = context === "personal" ? "" : current;

  function pick(value: string) {
    setOpen(false);
    if (value === selected) return;
    if (value === "") return router.push(settingsHome("personal"));
    if (value === current) return router.push(settingsHome("workspace"));
    window.location.assign(workspaceUrl(value, current, settingsHome("workspace")));
  }

  return (
    <Popover onOpenChange={(d) => setOpen(d.open)} open={open} positioning={{ placement: "bottom-end", gutter: 6 }}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline">
          <ArrowLeftRight />
          Switch settings context
          <ChevronDown />
        </Button>
      </PopoverTrigger>
      {/* As CommandDialogContent does: the Command is the surface, so the popover drops its own border and padding. */}
      <PopoverContent className="w-80 border-0 bg-transparent p-0">
        <Command
          collection={collection}
          inputValue={text}
          onInputValueChange={(d) => setText(d.inputValue)}
          onValueChange={(d) => d.value[0] !== undefined && pick(d.value[0])}
          open
        >
          <CommandInput placeholder="Find a workspace…" />
          <CommandContent>
            <CommandEmpty>No workspace matches.</CommandEmpty>
            <CommandList>
              {collection.group().map(([group, items]) => (
                <CommandGroup heading={group} key={group}>
                  {items.map((c) => (
                    <CommandItem item={c} key={c.value || "me"}>
                      <Avatar className="size-6">
                        <AvatarFallback className="text-[10px]">
                          {c.group === "You" ? initials(c.label) : <Building2 className="size-3.5" />}
                        </AvatarFallback>
                      </Avatar>
                      <span className="min-w-0 flex-1 truncate">{c.label}</span>
                      <span className="shrink-0 text-muted-foreground text-xs">{c.detail}</span>
                      {c.value === selected && <Check className="size-4" />}
                    </CommandItem>
                  ))}
                </CommandGroup>
              ))}
            </CommandList>
          </CommandContent>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/**
 * Settings' frame, as GitHub draws it: whose settings these are and the switch to the other context
 * across the top, the context's sidebar grouped by subject, the page beside it at the full width.
 * The switch is offered to someone who is an Owner somewhere: anyone else has only their own.
 */
export function SettingsFrame({ context, children }: { context: SettingsContext; children: React.ReactNode }) {
  const pathname = usePathname();
  const { session } = useSession();
  const branding = useBranding();
  const me = session?.user.name ?? session?.user.email ?? "";
  const ownerSomewhere = session?.organizations.some((o) => o.roles.includes("owner")) ?? false;
  const who =
    context === "workspace"
      ? { name: branding.name, description: "Workspace settings · you are an Owner" }
      : { name: me, description: "Your personal account" };

  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden">
      <div className="flex items-center gap-3 px-6 pt-6 pb-2">
        <Avatar className="size-10">
          <AvatarFallback>{context === "workspace" ? <Building2 className="size-5" /> : initials(me)}</AvatarFallback>
        </Avatar>
        <span className="flex min-w-0 flex-col">
          <span className="truncate font-semibold text-base">{who.name}</span>
          <span className="truncate text-muted-foreground text-sm">{who.description}</span>
        </span>
        {ownerSomewhere && (
          <div className="ms-auto">
            <ContextSwitcher context={context} />
          </div>
        )}
      </div>
      <ShellBody className="min-h-0 w-full flex-1 overflow-hidden">
        <ShellAside aria-label="Settings" className="w-1/5 min-w-50 max-w-62.5 overflow-auto border-e-0">
          {settingsGroups(context).map((group) => (
            <nav aria-label={group.heading} key={group.heading}>
              <SidebarGroup>
                <SidebarGroupLabel>{group.heading}</SidebarGroupLabel>
                <SidebarMenu>
                  {group.sections.map((section) => (
                    <SidebarMenuItem key={section.href}>
                      <SidebarMenuButton asChild isActive={isActivePath(pathname, section.href)}>
                        <Link href={section.href}>
                          <section.icon />
                          <span className="truncate">{section.label}</span>
                        </Link>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroup>
            </nav>
          ))}
        </ShellAside>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
      </ShellBody>
    </div>
  );
}

/** GitHub's page title: the heading, a line under it, then the page. `actions` sit at its end. */
export function SettingsTitle({ title, description, actions }: { title: string; description: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <SectionHeader className="border-b pb-4" scale="page">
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

/** One of a settings page's own sections: a heading, a line, and its fields. */
export function SettingsBlock({ title, description, children }: { title: string; description: React.ReactNode; children: React.ReactNode }) {
  return (
    <SectionRoot className="gap-4" fill={false}>
      <SectionHeader>
        <SectionTitleGroup>
          <SectionTitle>{title}</SectionTitle>
          <SectionDescription>{description}</SectionDescription>
        </SectionTitleGroup>
      </SectionHeader>
      <SectionBody>{children}</SectionBody>
    </SectionRoot>
  );
}

/**
 * Said on a page whose rows are still `lib/pending.ts`'s: an example, until the route that `issue`
 * names lands. It goes with that file.
 */
export function Pending({ issue }: { issue: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge variant="warning">Example data</Badge>
      </TooltipTrigger>
      <TooltipContent>Nothing here is saved yet: it is read from the server once {issue} lands.</TooltipContent>
    </Tooltip>
  );
}
