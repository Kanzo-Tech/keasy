"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { createListCollection } from "@ark-ui/react/collection";
import { useSuspenseQueries } from "@tanstack/react-query";
import { Check, FileText, Plus } from "lucide-react";
import {
  Button,
  Command,
  CommandContent,
  CommandEmpty,
  CommandFooter,
  CommandGroup,
  CommandItem,
  CommandList,
  Kbd,
  Spinner,
} from "@kanzo-tech/ui";
import { closePalette, openPalette, PaletteInput, PalettePage } from "@/components/command-palette";
import { $api } from "@/lib/api/client";
import { reference, type StorageConnection } from "@/lib/connections";
import { formatOf } from "@/lib/rdf/import";

interface Entry {
  value: string;
  label: string;
  group: string;
  size: number;
}

const BYTES = new Intl.NumberFormat("en", { notation: "compact", style: "unit", unit: "byte", unitDisplay: "narrow" });

/** The ⌘K page *Add from external data* is. */
const PAGE = "add-from-a-connection";

/**
 * *Add from external data*, the one door files come in through: a page of ⌘K with every RDF file the
 * workspace's sources hold, in one search, not a tree to walk. Picking a file adds it, or takes it
 * away again; the page stays open so several are picked at once. Files from the computer are
 * uploaded to a connection first, in its Files tab.
 */
export function AddData({
  sources,
  picked,
  onToggle,
  opening,
}: {
  sources: readonly StorageConnection[];
  picked: readonly string[];
  onToggle: (reference: string, size: number) => void;
  /** A connection to open the page on, searching its files: the one just made. */
  opening?: string;
}) {
  // Arrived from a connection just made: the page opens on its files.
  useEffect(() => {
    if (opening) openPalette(PAGE);
  }, [opening]);
  return (
    <>
      <Button onClick={() => openPalette(PAGE)} size="sm" variant={picked.length === 0 ? "default" : "outline"}>
        <Plus />
        Add from external data
      </Button>
      <PalettePage id={PAGE} title="Add from external data">
        <Suspense
          fallback={
            <div className="grid h-40 place-items-center">
              <Spinner className="text-muted-foreground" />
            </div>
          }
        >
          <Files initial={opening ? `@${opening}/` : ""} onToggle={onToggle} picked={picked} sources={sources} />
        </Suspense>
      </PalettePage>
    </>
  );
}

function Files({
  sources,
  picked,
  onToggle,
  initial,
}: {
  sources: readonly StorageConnection[];
  picked: readonly string[];
  onToggle: (reference: string, size: number) => void;
  initial: string;
}) {
  const listings = useSuspenseQueries({
    queries: sources.map((c) => $api.queryOptions("get", "/v1/external-locations/{name}/files", { params: { path: { name: c.name } } })),
  });
  const entries = useMemo(
    () =>
      sources.flatMap((c, i) =>
        (listings[i]?.data?.files ?? []).flatMap<Entry>(({ path, size }) => {
          const ref = reference(c, path);
          return formatOf(ref) ? [{ value: ref, label: ref.slice(c.name.length + 2), group: `@${c.name}`, size }] : [];
        }),
      ),
    [sources, listings],
  );
  const [text, setText] = useState(initial);
  const found = useMemo(() => {
    const terms = text.toLowerCase().split(/\s+/).filter(Boolean);
    return entries.filter((e) => terms.every((t) => `${e.value} ${e.label}`.toLowerCase().includes(t)));
  }, [entries, text]);
  const collection = useMemo(() => createListCollection({ items: found, groupBy: (e) => e.group }), [found]);

  return (
    <Command
      collection={collection}
      inputValue={text}
      onInputValueChange={(d) => setText(d.inputValue)}
      onValueChange={(d) => {
        const entry = entries.find((e) => e.value === d.value[0]);
        if (entry) onToggle(entry.value, entry.size);
      }}
    >
      <PaletteInput
        placeholder={entries.length > 0 ? "Search RDF files in every location…" : "No RDF files in your external data yet"}
      />
      {entries.length > 0 && (
        <CommandContent>
          <CommandEmpty>No results found.</CommandEmpty>
          <CommandList>
            {collection.group().map(([group, items]) => (
              <CommandGroup heading={group} key={group}>
                {items.map((item) => (
                  <CommandItem item={item} key={item.value}>
                    {picked.includes(item.value) ? <Check aria-label="Added" className="text-primary" /> : <FileText aria-hidden />}
                    <span className="min-w-0 flex-1 truncate font-mono text-xs">{item.label}</span>
                    <span className="shrink-0 text-muted-foreground text-xs">{BYTES.format(item.size)}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </CommandContent>
      )}
      {entries.length > 0 && (
        <CommandFooter>
          <span className="flex items-center gap-1.5">
            <Kbd>↵</Kbd> to add or remove
          </span>
          <Button onClick={closePalette} size="sm">
            Done{picked.length > 0 ? ` · ${picked.length}` : ""}
          </Button>
        </CommandFooter>
      )}
    </Command>
  );
}
