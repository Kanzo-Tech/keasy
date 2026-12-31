"use client";

import { createContext, Suspense, use, useMemo, useState, type ComponentProps, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import { createListCollection } from "@ark-ui/react/collection";
import {
  Database,
  FileInput,
  House,
  Network,
  Plus,
  Settings,
  Upload,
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
import { useSuspenseQuery } from "@tanstack/react-query";
import { $api, locationsQuery, type Schemas } from "@/lib/api/client";
import { settled } from "@/lib/api/settled";
import { builtFrom, EXAMPLES } from "@/lib/examples";
import { STATUS } from "@/lib/graphs";
import { filesHref, locationHref, uploadables } from "@/lib/uploads";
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
const forward = (page: string) => usePalette.setState((s) => ({ stack: [...s.stack, page] }));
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
    <>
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
        <CommandDialogContent description="Jump to a graph, an external location or a page, or make something" title="Search">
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
      <UploadFiles />
    </>
  );
}

const UPLOAD_FILES = "upload-files";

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
  /** Where it goes, or the page of the palette it opens. */
  to: { href: string } | { page: string };
  icon: LucideIcon;
  /** Words it is also found by. */
  keywords?: string;
}

const graphHref = (g: Schemas["Graph"]) => (g.status === "completed" ? `/graphs/${g.id}/discover` : `/graphs/${g.id}`);

function useEntries(): Entry[] {
  const { can } = useSession();
  const member = can("member");
  const owner = can("owner");
  const graphs = settled($api.useSuspenseQuery("get", "/v1/graphs"));
  const locations = settled(useSuspenseQuery(locationsQuery));
  return useMemo(() => {
    const uploads = uploadables(locations);
    // One entry a name: the newest graph of that name is the one meant.
    const seen = new Set<string>();
    const latest = graphs.filter((g) => {
      const key = g.name ?? g.id;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const go = (label: string, href: string, icon: LucideIcon): Entry => ({ value: `go:${href}`, label, group: "Go to", to: { href }, icon });
    return [
      ...latest.map<Entry>((g) => ({
        value: `graph:${g.id}`,
        label: g.name ?? g.id.slice(0, 8),
        detail: g.status === "completed" ? WORDS.explore : STATUS[g.status].label,
        group: WORDS.graphs,
        to: { href: graphHref(g) },
        icon: Network,
      })),
      ...EXAMPLES.map<Entry>((example) => {
        const built = builtFrom(example, graphs);
        return {
          value: `example:${example.connection}/${example.folder}`,
          label: example.title,
          detail: built ? WORDS.explore : "Build it",
          group: "Examples",
          to: { href: built ? graphHref(built) : "/graphs/new" },
          icon: example.icon,
          keywords: `${example.connection} ${example.blurb}`,
        };
      }),
      ...locations.map<Entry>((l) => ({
        value: `location:${l.name}`,
        label: `@${l.name}`,
        detail: l.managed ? WORDS.output : undefined,
        group: "External data",
        to: { href: locationHref(l.name) },
        icon: Database,
      })),
      ...(member
        ? [
            { value: "new:graph", label: `New ${lower(WORDS.graph)}`, group: "Create", to: { href: "/graphs/new" }, icon: Network },
            { value: "new:import", label: "Import RDF", group: "Create", to: { href: "/graphs/new/import" }, icon: FileInput },
            {
              value: "new:upload",
              label: "Upload files",
              group: "Create",
              // With one place to put them, straight there.
              to: uploads.length === 1 ? { href: filesHref(uploads[0]!.name) } : { page: UPLOAD_FILES },
              icon: Upload,
            },
          ]
        : []),
      ...(owner
        ? [{ value: "new:location", label: "New external location", group: "Create", to: { href: "/external-data/new" }, icon: Plus }]
        : []),
      go("Dashboard", "/", House),
      go(WORDS.graphs, "/graphs", Network),
      go("External data", "/external-data", Database),
      go("Settings", "/settings", Settings),
    ];
  }, [graphs, locations, member, owner]);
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
        if ("page" in picked.to) return forward(picked.to.page);
        close();
        router.push(picked.to.href);
      }}
    >
      <CommandInput placeholder="Search graphs, external data, pages…" />
      <CommandContent>
        <CommandEmpty>No results found.</CommandEmpty>
        <CommandList>
          {collection.group().map(([group, items]) => (
            <CommandGroup heading={group} key={group}>
              {items.map((item) => (
                <CommandItem item={item} key={item.value}>
                  <item.icon aria-hidden />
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

/** *Upload files*: the locations that accept them; files are uploaded in the one picked, in its Files tab. */
function UploadFiles() {
  return (
    <PalettePage id={UPLOAD_FILES} title="Upload files">
      <Suspense
        fallback={
          <div className="grid h-40 place-items-center">
            <Spinner className="text-muted-foreground" />
          </div>
        }
      >
        <UploadTargets />
      </Suspense>
    </PalettePage>
  );
}

const TURN_ON = { value: "turn-on", label: "Give Members write access to a location", href: "/external-data" };

function UploadTargets() {
  const router = useRouter();
  const owner = useSession().can("owner");
  const locations = settled(useSuspenseQuery(locationsQuery));
  const targets = useMemo(
    () => uploadables(locations).map((l) => ({ value: l.name, label: `@${l.name}`, href: filesHref(l.name), url: l.url })),
    [locations],
  );
  const [text, setText] = useState("");
  const found = useMemo(() => {
    if (targets.length === 0) return owner ? [{ ...TURN_ON, url: "" }] : [];
    const terms = text.toLowerCase().split(/\s+/).filter(Boolean);
    return targets.filter((t) => terms.every((term) => `${t.label} ${t.url}`.toLowerCase().includes(term)));
  }, [targets, owner, text]);
  const collection = useMemo(() => createListCollection({ items: found }), [found]);

  return (
    <Command
      collection={collection}
      inputValue={text}
      onInputValueChange={(d) => setText(d.inputValue)}
      onValueChange={(d) => {
        const picked = found.find((t) => t.value === d.value[0]);
        if (!picked) return;
        closePalette();
        router.push(picked.href);
      }}
    >
      <PaletteInput placeholder={targets.length > 0 || found.length > 0 ? "Upload to…" : "No location accepts uploads yet"} />
      {(targets.length > 0 || found.length > 0) && (
        <CommandContent>
          <CommandEmpty>No results found.</CommandEmpty>
          <CommandList>
            {found.map((item) => (
              <CommandItem item={item} key={item.value}>
                {item.value === TURN_ON.value ? <Settings aria-hidden /> : <Database aria-hidden />}
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                {item.url && <span className="shrink-0 truncate font-mono text-muted-foreground text-xs">{item.url}</span>}
              </CommandItem>
            ))}
          </CommandList>
        </CommandContent>
      )}
      {found.length > 0 && (
        <CommandFooter>
          <span className="flex items-center gap-1.5">
            <Kbd>↵</Kbd> to open its Files
          </span>
        </CommandFooter>
      )}
    </Command>
  );
}
