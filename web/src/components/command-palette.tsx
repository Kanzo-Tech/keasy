"use client";

import { Suspense, useMemo, useState } from "react";
import { createListCollection } from "@ark-ui/react/collection";
import {
  Database,
  FileInput,
  Home,
  Network,
  Plus,
  Settings2,
  Sparkles,
  Workflow,
  type LucideIcon,
  Upload,
} from "lucide-react";
import {
  Command,
  CommandContent,
  CommandDialog,
  CommandDialogContent,
  CommandEmpty,
  CommandFooter,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  Kbd,
  Spinner,
} from "@kanzo-tech/ui";
import { useRouter } from "@kanzo-tech/navigation/next";
import { useSession } from "@kanzo-tech/auth";
import { $api, type Schemas } from "@/lib/api/client";
import { settled } from "@/lib/api/settled";
import { builtFrom, EXAMPLES } from "@/lib/examples";
import { STATUS } from "@/lib/graphs";
import { lower, WORDS } from "@/lib/vocabulary";
import { openUpload } from "@/components/upload/upload-store";

/**
 * The workspace's one palette, Linear's and Raycast's: ⌘K (Ctrl+K elsewhere) from any page but
 * Discover, where the same key searches the graph itself. One search over the graphs — a completed
 * one opens in Discover — the examples, the connections, the pages and what can be made.
 */
export function CommandPalette({ open, onOpenChange, hotkey }: { open: boolean; onOpenChange: (open: boolean) => void; hotkey: boolean }) {
  return (
    <CommandDialog hotkey={hotkey ? "mod+k" : undefined} onOpenChange={(d) => onOpenChange(d.open)} open={open}>
      <CommandDialogContent description="Jump to a graph, a connection or a page, or make something" title="Search">
        <Suspense
          fallback={
            <div className="grid h-40 place-items-center">
              <Spinner className="text-muted-foreground" />
            </div>
          }
        >
          <Palette close={() => onOpenChange(false)} />
        </Suspense>
      </CommandDialogContent>
    </CommandDialog>
  );
}

interface Entry {
  value: string;
  label: string;
  detail?: string;
  group: string;
  /** Where it goes, or what it does instead. */
  href?: string;
  run?: () => void;
  icon: LucideIcon | string;
  /** Words it is also found by. */
  keywords?: string;
}

const graphHref = (g: Schemas["Graph"]) => (g.status === "completed" ? `/graphs/${g.id}/discover` : `/graphs/${g.id}`);

function useEntries(): Entry[] {
  const editor = useSession().can("editor");
  const graphs = settled($api.useSuspenseQuery("get", "/v1/graphs"));
  const connections = settled($api.useSuspenseQuery("get", "/v1/connections"));
  return useMemo(() => {
    // One entry a name: the newest graph of that name is the one meant.
    const seen = new Set<string>();
    const latest = graphs.filter((g) => {
      const key = g.name ?? g.id;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const go = (label: string, href: string, icon: LucideIcon): Entry => ({ value: `go:${href}`, label, group: "Go to", href, icon });
    return [
      ...latest.map<Entry>((g) => ({
        value: `graph:${g.id}`,
        label: g.name ?? g.id.slice(0, 8),
        detail: g.status === "completed" ? WORDS.explore : STATUS[g.status].label,
        group: WORDS.graphs,
        href: graphHref(g),
        icon: Network,
      })),
      ...EXAMPLES.map<Entry>((example) => {
        const built = builtFrom(example, graphs);
        return {
          value: `example:${example.connection}`,
          label: example.title,
          detail: built ? WORDS.explore : "Build it",
          group: "Examples",
          href: built ? graphHref(built) : "/graphs/new",
          icon: example.emoji,
          keywords: `${example.connection} ${example.blurb}`,
        };
      }),
      ...connections.map<Entry>((c) => ({
        value: `connection:${c.name}`,
        label: `@${c.name}`,
        detail: c.target.direction === "source" ? "Source" : WORDS.output,
        group: "Connections",
        href: `/connections/${encodeURIComponent(c.name)}`,
        icon: Database,
      })),
      ...(editor
        ? [
            { value: "new:graph", label: `New ${lower(WORDS.graph)}`, group: "Create", href: "/graphs/new", icon: Plus },
            { value: "new:assistant", label: `New ${lower(WORDS.graph)} with the assistant`, group: "Create", href: "/graphs/new/assistant", icon: Sparkles },
            { value: "new:import", label: "Import RDF", group: "Create", href: "/graphs/new/import", icon: FileInput },
            { value: "new:upload", label: "Upload files", group: "Create", run: () => openUpload(), icon: Upload, keywords: "add data drop computer" },
            { value: "new:connection", label: "New connection", group: "Create", href: "/connections/new", icon: Plus },
          ]
        : []),
      go("Dashboard", "/", Home),
      go(WORDS.graphs, "/graphs", Workflow),
      go("Connections", "/connections", Database),
      go("Settings", "/settings", Settings2),
    ];
  }, [graphs, connections, editor]);
}

function Palette({ close }: { close: () => void }) {
  const router = useRouter();
  const entries = useEntries();
  const [text, setText] = useState("");
  const found = useMemo(() => {
    const terms = text.toLowerCase().split(/\s+/).filter(Boolean);
    if (terms.length === 0) return entries.filter((e) => e.group !== WORDS.graphs || entries.indexOf(e) < 6);
    return entries.filter((e) => {
      const hay = `${e.label} ${e.keywords ?? ""} ${e.group}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
  }, [entries, text]);
  const collection = useMemo(() => createListCollection({ items: found, groupBy: (item) => item.group }), [found]);

  return (
    <Command
      collection={collection}
      inputValue={text}
      onInputValueChange={(d) => setText(d.inputValue)}
      onValueChange={(d) => {
        const picked = found.find((e) => e.value === d.value[0]);
        if (!picked) return;
        close();
        if (picked.run) picked.run();
        else if (picked.href) router.push(picked.href);
      }}
    >
      <CommandInput placeholder="Search graphs, connections, pages…" />
      <CommandContent>
        <CommandEmpty>Nothing matches “{text}”.</CommandEmpty>
        <CommandList>
          {collection.group().map(([group, items]) => (
            <CommandGroup heading={group} key={group}>
              {items.map((item) => (
                <CommandItem item={item} key={item.value}>
                  {typeof item.icon === "string" ? (
                    <span aria-hidden className="w-4 text-center">
                      {item.icon}
                    </span>
                  ) : (
                    <item.icon aria-hidden />
                  )}
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  {item.detail && <span className="shrink-0 text-muted-foreground text-xs">{item.detail}</span>}
                </CommandItem>
              ))}
            </CommandGroup>
          ))}
        </CommandList>
      </CommandContent>
      <CommandFooter>
        <span className="flex items-center gap-1.5">
          <Kbd>↑</Kbd>
          <Kbd>↓</Kbd> to move
        </span>
        <span className="flex items-center gap-1.5">
          <Kbd>↵</Kbd> to open
        </span>
      </CommandFooter>
    </Command>
  );
}
