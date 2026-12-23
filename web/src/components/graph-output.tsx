"use client";

import { useMemo, useState } from "react";
import { createListCollection } from "@ark-ui/react/collection";
import { Check, Database } from "lucide-react";
import { Button, Command, CommandContent, CommandEmpty, CommandFooter, CommandGroup, CommandItem, CommandList, Kbd } from "@kanzo-tech/ui";
import { closePalette, openPalette, PaletteInput, PalettePage } from "@/components/command-palette";
import type { StorageConnection } from "@/lib/connections";
import { folderProblem } from "@/app/(main)/(chrome)/(editor)/graphs/new/_parts/folder";

const PAGE = "graph-output";

export interface Output {
  connection: string;
  folder: string;
}

/**
 * Where a graph is written, in a status bar: `→ @Workspace/nobel-3k9x2a/`, which opens the ⌘K page
 * *Graph output*. There the field is the folder, and each connection the graph can be written to is
 * an entry; ↵ writes it there.
 */
export function GraphOutput({ sinks, value, onChange }: { sinks: readonly StorageConnection[]; value: Output | null; onChange: (output: Output) => void }) {
  if (sinks.length === 0) return <span className="truncate">No connection to write the graph to</span>;
  return (
    <>
      <Button className="h-6 px-2 font-mono text-xs" onClick={() => openPalette(PAGE)} size="sm" variant="ghost">
        {value ? `→ @${value.connection}/${value.folder}/` : "Choose where it is written"}
      </Button>
      <PalettePage id={PAGE} title="Graph output">
        <Page onChange={onChange} sinks={sinks} value={value} />
      </PalettePage>
    </>
  );
}

function Page({ sinks, value, onChange }: { sinks: readonly StorageConnection[]; value: Output | null; onChange: (output: Output) => void }) {
  const [text, setText] = useState(value?.folder ?? "");
  const folder = text.trim().replace(/\/+$/, "");
  const problem = folder ? folderProblem(folder) : "Name the folder the graph is written to.";
  const collection = useMemo(
    () => createListCollection({ items: problem ? [] : sinks.map((c) => ({ value: c.name, label: `@${c.name}/${folder}/` })) }),
    [sinks, folder, problem],
  );
  return (
    <Command
      collection={collection}
      inputValue={text}
      onInputValueChange={(d) => setText(d.inputValue)}
      onValueChange={(d) => {
        const connection = d.value[0];
        if (!connection || problem) return;
        onChange({ connection, folder });
        closePalette();
      }}
    >
      <PaletteInput placeholder="Folder the graph is written to…" />
      <CommandContent>
        <CommandEmpty>{problem}</CommandEmpty>
        <CommandList>
          <CommandGroup heading="Write it to">
            {collection.items.map((item) => (
              <CommandItem item={item} key={item.value}>
                {item.value === value?.connection ? <Check aria-label="Current" className="text-primary" /> : <Database aria-hidden />}
                <span className="min-w-0 flex-1 truncate font-mono text-xs">{item.label}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        </CommandList>
      </CommandContent>
      <CommandFooter>
        <span className="flex items-center gap-1.5">
          <Kbd>↵</Kbd> to write it there
        </span>
      </CommandFooter>
    </Command>
  );
}
