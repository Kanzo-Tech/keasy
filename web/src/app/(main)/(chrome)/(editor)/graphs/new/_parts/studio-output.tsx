"use client";

import { useMemo, useState } from "react";
import { Check, Database } from "lucide-react";
import {
  Button,
  Command,
  CommandContent,
  CommandEmpty,
  CommandFooter,
  CommandItem,
  CommandList,
  createListCollection,
  Kbd,
} from "@kanzo-tech/ui";
import { closePalette, openPalette, PaletteInput, PalettePage } from "@/components/command-palette";
import type { StorageConnection } from "@/lib/connections";

/** The ⌘K page *Graph output* is. */
const PAGE = "graph-output";

/**
 * Where the graph's output is written — a sink, and a folder under it — said quietly in the status
 * bar, as an editor's footer says a file's path: the connection's icon, then `@Workspace output/nobel/`. Pressed, it opens the
 * ⌘K page *Graph output*, the writable connections to pick one of. The folder follows the graph's
 * name. `invalid` marks it when Build is held up by where it lands.
 */
export function StudioOutput({
  connections,
  sink,
  folder,
  invalid,
  onSink,
}: {
  connections: readonly StorageConnection[];
  /** The sink chosen, by name, or `null` while none is. */
  sink: string | null;
  folder: string;
  invalid: boolean;
  onSink: (sink: string) => void;
}) {
  // Only a writable connection can hold output: keasy models that as `direction: "sink"`.
  const sinks = useMemo(() => connections.filter((c) => c.direction === "sink"), [connections]);
  const chosen = sinks.find((c) => c.name === sink);
  return (
    <>
      <Button
        className="min-w-0 font-mono text-xs data-[invalid]:text-destructive"
        data-invalid={invalid || !chosen ? "" : undefined}
        onClick={() => openPalette(PAGE)}
        size="sm"
        title="Where the graph lands"
        variant="ghost"
      >
        <Database aria-hidden />
        <span className="truncate">{chosen ? `@${chosen.name}/${folder}/` : "Pick where it lands"}</span>
      </Button>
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

/** The page's list: the writable connections, the chosen one checked. */
function Sinks({ sinks, sink, onSelect }: { sinks: readonly StorageConnection[]; sink: string | null; onSelect: (sink: string) => void }) {
  const [text, setText] = useState("");
  const found = useMemo(() => sinks.filter((c) => `${c.name} ${c.url}`.toLowerCase().includes(text.toLowerCase().trim())), [sinks, text]);
  const collection = useMemo(
    () => createListCollection({ items: found, itemToValue: (c) => c.name, itemToString: (c) => c.name }),
    [found],
  );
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
          {sinks.length === 0
            ? "No workspace storage yet. Ask an admin to set it up in Settings → Workspace storage."
            : `No connection matches “${text}”.`}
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
