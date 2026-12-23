"use client";

import { createContext, Suspense, use, useMemo, useState, type ComponentProps, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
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
  Badge,
  InputGroupAddon,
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

interface PaletteState {
  open: boolean;
  /** The pages opened over the root, the last one showing; empty is the root. */
  stack: string[];
  /** Opened straight on a page, by a button on the screen: going back from it closes. */
  direct: boolean;
  /** Where the showing page draws itself. */
  slot: HTMLElement | null;
}

const usePalette = create<PaletteState>(() => ({ open: false, stack: [], direct: false, slot: null }));

/** ⌘K, on its root, or straight on one of its pages (`<PalettePage id>`) from a button on the screen. */
export const openPalette = (page?: string) => usePalette.setState({ open: true, stack: page ? [page] : [], direct: !!page });
export const closePalette = () => usePalette.setState({ open: false, stack: [], direct: false });
/** One page back: to the root, or closed when the page was opened straight. */
const back = () => {
  const { stack, direct } = usePalette.getState();
  if (stack.length <= 1 && direct) closePalette();
  else usePalette.setState({ stack: stack.slice(0, -1) });
};

/**
 * The workspace's one palette, Raycast's: ⌘K (Ctrl+K elsewhere) from any page but Discover, where
 * the same key searches the graph itself. Its root is one search over the graphs — a completed one
 * opens in Discover — the examples, the connections, the pages and what can be made. Everything
 * else that asks the person to pick is a page of it (`PalettePage`), never a dialog of its own: esc
 * goes back a page, ⌫ in an empty field to the root.
 */
export function CommandPalette({ hotkey }: { hotkey: boolean }) {
  const open = usePalette((s) => s.open);
  const paged = usePalette((s) => s.stack.length > 0);
  return (
    <CommandDialog
      hotkey={hotkey ? "mod+k" : undefined}
      onEscapeKeyDown={(e) => {
        if (usePalette.getState().stack.length === 0) return;
        e.preventDefault();
        back();
      }}
      onOpenChange={(d) => (d.open ? openPalette() : closePalette())}
      open={open}
    >
      <CommandDialogContent description="Jump to a graph, a connection or a page, or make something" title="Search">
        <div
          className="contents"
          onKeyDownCapture={(e) => {
            const field = e.target as HTMLInputElement;
            if (e.key !== "Backspace" || field.tagName !== "INPUT" || field.value !== "" || !paged) return;
            e.preventDefault();
            usePalette.setState({ stack: [], direct: false });
          }}
        >
          {paged ? (
            <div className="contents" ref={(slot) => usePalette.setState({ slot })} />
          ) : (
            <Suspense
              fallback={
                <div className="grid h-40 place-items-center">
                  <Spinner className="text-muted-foreground" />
                </div>
              }
            >
              <Palette close={closePalette} />
            </Suspense>
          )}
        </div>
      </CommandDialogContent>
    </CommandDialog>
  );
}

const PageTitle = createContext<string | null>(null);

/**
 * A page of ⌘K: whoever needs the person to pick mounts it beside the button that opens it
 * (`openPalette(id)`), so what it shows stays theirs, live; the palette draws it while it is the
 * page showing. Its body is a `Command` with a `PaletteInput`, as the root's.
 */
export function PalettePage({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  const showing = usePalette((s) => s.open && s.stack.at(-1) === id);
  const slot = usePalette((s) => s.slot);
  if (!showing || !slot) return null;
  return createPortal(<PageTitle value={title}>{children}</PageTitle>, slot);
}

/** The page's field: its name in a chip before what is typed, where the person is. */
export function PaletteInput(props: ComponentProps<typeof CommandInput>) {
  const title = use(PageTitle);
  return (
    <CommandInput {...props}>
      {title && (
        <InputGroupAddon>
          <Badge variant="secondary">{title}</Badge>
        </InputGroupAddon>
      )}
    </CommandInput>
  );
}

interface Entry {
  value: string;
  label: string;
  detail?: string;
  group: string;
  href: string;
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
        router.push(picked.href);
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
