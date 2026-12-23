"use client";

import { useMemo, useState } from "react";
import { createListCollection } from "@ark-ui/react/collection";
import { Check, Database } from "lucide-react";
import { Command, CommandContent, CommandEmpty, CommandFooter, CommandItem, CommandList, Kbd } from "@kanzo-tech/ui";
import { closePalette, openPalette, PaletteInput, PalettePage } from "@/components/command-palette";
import type { StorageConnection } from "@/lib/connections";

/** The ⌘K page *Graph output* is. */
const PAGE = "graph-output";

/**
 * Where a graph is written, in a status bar, as an editor's footer says a file's path:
 * `→ @Workspace output/nobel/`. Pressed, it opens the ⌘K page *Graph output*, the writable
 * connections to pick one of. The folder follows the graph's name. `invalid` marks it when building
 * is held up by where it lands.
 */
export function GraphOutput({
  sinks,
  sink,
  folder,
  invalid = false,
  onSink,
}: {
  sinks: readonly StorageConnection[];
  /** The sink chosen, by name, or `null` while none is. */
  sink: string | null;
  folder: string;
  invalid?: boolean;
  onSink: (sink: string) => void;
}) {
  const chosen = sinks.find((c) => c.name === sink);
  return (
    <>
      <button
        className="flex min-w-0 items-center gap-1.5 rounded border px-1.5 font-mono text-foreground text-xs hover:bg-accent data-[invalid]:border-destructive data-[invalid]:text-destructive"
        data-invalid={invalid || !chosen ? "" : undefined}
        onClick={() => openPalette(PAGE)}
        title="Where the graph is written"
        type="button"
      >
        <span className="truncate">{chosen ? `→ @${chosen.name}/${folder}/` : "→ Pick where it is written"}</span>
      </button>
      <PalettePage id={PAGE} title="Graph output">
        <Sinks
          onSelect={(name) => {
            onSink(name);
            closePalette();
          }}
          sink={sink}
          sinks={sinks}
        />
      </PalettePage>
    </>
  );
}

function Sinks({ sinks, sink, onSelect }: { sinks: readonly StorageConnection[]; sink: string | null; onSelect: (sink: string) => void }) {
  const [text, setText] = useState("");
  const found = useMemo(() => sinks.filter((c) => `${c.name} ${c.url}`.toLowerCase().includes(text.toLowerCase().trim())), [sinks, text]);
  const collection = useMemo(() => createListCollection({ items: found, itemToValue: (c) => c.name, itemToString: (c) => c.name }), [found]);
  return (
    <Command
      collection={collection}
      inputValue={text}
      onInputValueChange={(d) => setText(d.inputValue)}
      onValueChange={(d) => {
        const value = d.value[0];
        if (value) onSelect(value);
      }}
    >
      <PaletteInput placeholder="Search the connections a graph can be written to…" />
      <CommandContent>
        <CommandEmpty>
          {sinks.length === 0 ? "No connection a graph can be written to yet. Ask an admin to add one." : `No connection matches “${text}”.`}
        </CommandEmpty>
        <CommandList>
          {found.map((c) => (
            <CommandItem item={c} key={c.name}>
              {c.name === sink ? <Check aria-label="Chosen" className="text-primary" /> : <Database aria-hidden />}
              <span className="shrink-0 font-mono text-xs">@{c.name}</span>
              <span className="min-w-0 flex-1 truncate text-muted-foreground text-xs">{c.url}</span>
            </CommandItem>
          ))}
        </CommandList>
      </CommandContent>
      <CommandFooter>
        <span className="flex items-center gap-1.5">
          <Kbd>↵</Kbd> to write the graph there
        </span>
      </CommandFooter>
    </Command>
  );
}
