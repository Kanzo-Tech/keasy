"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useSuspenseQueries } from "@tanstack/react-query";
import { BookMarked, Check, FileText, Plus, X } from "lucide-react";
import {
  Badge,
  Button,
  Command,
  CommandContent,
  CommandEmpty,
  CommandFooter,
  CommandGroup,
  CommandItem,
  CommandList,
  createListCollection,
  FormatByte,
  InputGroupButton,
  Kbd,
  Spinner,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@kanzo-tech/ui";
import { closePalette, openPalette, PaletteInput, PalettePage } from "@/components/command-palette";
import type { StorageConnection } from "@/lib/connections";
import { connectionNode, type SourceBranch, type SourceFile, type SourceNode } from "../sources";

export interface SourceBarProps {
  /** The connections whose files can be picked: the sources, not the sink. */
  connections: readonly StorageConnection[];
  /** A folder's children, listed when it is opened. */
  list: (node: SourceBranch) => Promise<SourceNode[]>;
  /** The picked files, by id. */
  selected: ReadonlySet<string>;
  /** The ids of the picked files that are vocabularies: drawn apart from the data. */
  vocabularies: ReadonlySet<string>;
  /** Pick `files`, or drop them. */
  onPick: (files: readonly SourceFile[], on: boolean) => void;
  /** Drop files by id: a card's cross. */
  onDrop: (ids: readonly string[]) => void;
}

/** How many file cards a connection shows before the rest are one: *+4 more files · Nobel laureates*. */
const SHOWN = 3;

/** A file id is `<connection>:<path>`. */
const split = (id: string) => {
  const colon = id.indexOf(":");
  return { connection: id.slice(0, colon), path: id.slice(colon + 1) };
};

/**
 * In the composer, once something is picked: what is picked as **file cards** — *awards.csv*, then *+4 more files · Nobel laureates* — each
 * with a cross (docs/design/assistant.md, *The + and the file cards*). A connection's vocabulary comes with
 * its data, as a card of its own (*Vocabulary · comes with Nobel laureates*), which the person may
 * remove.
 */
export function SourceBar({ selected, vocabularies, onDrop }: Pick<SourceBarProps, "selected" | "vocabularies" | "onDrop">) {
  if (selected.size === 0) return null;
  const byConnection = new Map<string, { data: string[]; vocabulary: string[] }>();
  for (const id of selected) {
    const { connection } = split(id);
    const entry = byConnection.get(connection) ?? { data: [], vocabulary: [] };
    (vocabularies.has(id) ? entry.vocabulary : entry.data).push(id);
    byConnection.set(connection, entry);
  }
  return (
    <span aria-label="Sources" className="contents" role="group">
      {[...byConnection].map(([connection, { data: ids, vocabulary }]) => (
        <span className="contents" data-connection={connection} key={connection}>
          {vocabulary.length > 0 && (
            <FileCard
              label={`${vocabulary.length === 1 ? "Vocabulary" : `${vocabulary.length} vocabularies`} · comes with ${connection}`}
              onDrop={() => onDrop(vocabulary)}
              title={vocabulary.map((id) => split(id).path).join("\n")}
              vocabulary
            />
          )}
          {ids.slice(0, SHOWN).map((id) => (
            <FileCard key={id} label={split(id).path.split("/").pop()!} onDrop={() => onDrop([id])} title={split(id).path} />
          ))}
          {ids.length > SHOWN && (
            <FileCard
              label={`+${ids.length - SHOWN} more ${ids.length - SHOWN === 1 ? "file" : "files"} · ${connection}`}
              onDrop={() => onDrop(ids.slice(SHOWN))}
              title={ids.slice(SHOWN).map((id) => split(id).path).join("\n")}
            />
          )}
        </span>
      ))}
    </span>
  );
}

/** A picked file, or the rest of a connection's, as a card with a cross. */
function FileCard({ label, title, vocabulary = false, onDrop }: { label: string; title: string; vocabulary?: boolean; onDrop: () => void }) {
  const Icon = vocabulary ? BookMarked : FileText;
  return (
    <Badge className="max-w-64 pe-0" data-file-card="" data-vocabulary={vocabulary || undefined} size="lg" title={title} variant="outline">
      <Icon aria-hidden className="text-muted-foreground" />
      <span className="truncate">{label}</span>
      <InputGroupButton aria-label={`Remove ${label}`} onClick={onDrop} size="icon-sm" variant="ghost">
        <X />
      </InputGroupButton>
    </Badge>
  );
}

/** Every file under `node`, listing the folders it holds as it goes. */
async function filesUnder(node: SourceBranch, list: SourceBarProps["list"]): Promise<SourceFile[]> {
  const children = await list(node);
  const nested = await Promise.all(children.map((c) => (c.kind === "file" ? [c] : filesUnder(c, list))));
  return nested.flat();
}

export type AddFilesProps = Pick<SourceBarProps, "connections" | "list" | "selected" | "onPick">;

/** The ⌘K page *Add from a connection* is: the same page Import RDF opens, over the files fossil reads. */
const PAGE = "add-from-a-connection";

/**
 * **Add from a connection**: a page of ⌘K with every file the workspace's sources hold that fossil
 * reads — data and vocabularies — in one search, grouped by connection, each checked when picked. The
 * page stays open as files are picked; **Done** closes it. Data picked brings its connection's
 * vocabulary with it: the two are one dataset.
 */
export function AddFiles({ connections, list, selected, onPick }: AddFilesProps) {
  // Arrived from a connection just made (`?connection=`): the page opens on its files. Outside the
  // router (a test) there are no params.
  const opening = useSearchParams()?.get("connection") ?? null;
  const opened = connections.some((c) => c.name === opening);
  useEffect(() => {
    if (opened) openPalette(PAGE);
  }, [opened]);
  const [text, setText] = useState(opened ? `@${opening}/` : "");
  return (
    <>
      {/* A + alone at the composer's bottom left, named by its tooltip, as Claude's: the field says the rest. */}
      <Tooltip>
        <TooltipTrigger asChild>
          <InputGroupButton aria-label="Add from a connection" onClick={() => openPalette(PAGE)} size="icon-sm" variant="ghost">
            <Plus />
          </InputGroupButton>
        </TooltipTrigger>
        <TooltipContent>Add from a connection</TooltipContent>
      </Tooltip>
      <PalettePage id={PAGE} title="Add from a connection">
        {/* What is typed is the page's, not the list's: typed while the connections are listed, it
            searches them when they arrive. */}
        <Suspense fallback={<Listing onText={setText} text={text} />}>
          <Files connections={connections} list={list} onPick={onPick} onText={setText} selected={selected} text={text} />
        </Suspense>
      </PalettePage>
    </>
  );
}

/** What is typed in the page's field, kept by the page across the listing and the list. */
type Search = { text: string; onText: (text: string) => void };

const NONE = createListCollection<SourceFile>({ items: [] });
const SEARCH = "Search the files in every connection…";

/** The page while the connections are listed: the field, taking what is typed, over a spinner. */
function Listing({ text, onText }: Search) {
  return (
    <Command collection={NONE} inputValue={text} onInputValueChange={(d) => onText(d.inputValue)}>
      <PaletteInput placeholder={SEARCH} />
      <div className="grid h-40 place-items-center">
        <Spinner className="text-muted-foreground" />
      </div>
    </Command>
  );
}

/** The page's list: every readable file of every connection, found by its connection, folder or name. */
function Files({ connections, list, selected, onPick, text, onText }: AddFilesProps & Search) {
  const listings = useSuspenseQueries({
    queries: connections.map((c) => ({
      queryKey: ["assistant", "files", c.name],
      queryFn: () => filesUnder(connectionNode(c), list),
      staleTime: 60_000,
    })),
  });
  const files = useMemo(() => listings.flatMap((l) => l.data), [listings]);
  const found = useMemo(() => {
    const terms = text.toLowerCase().split(/\s+/).filter(Boolean);
    return files.filter((f) => terms.every((t) => f.reference.toLowerCase().includes(t)));
  }, [files, text]);
  const collection = useMemo(
    () =>
      createListCollection({
        items: found,
        itemToValue: (f) => f.id,
        itemToString: (f) => f.reference,
        groupBy: (f) => `@${split(f.id).connection}`,
      }),
    [found],
  );
  const toggle = (file: SourceFile) => {
    const on = !selected.has(file.id);
    const connection = split(file.id).connection;
    const brought =
      on && !file.vocabulary ? files.filter((f) => f.vocabulary && split(f.id).connection === connection && !selected.has(f.id)) : [];
    onPick([file, ...brought], on);
  };
  // No file anywhere: the field alone says so, with no list and no foot under it.
  const bare = files.length === 0;
  return (
    <Command
      collection={collection}
      inputValue={text}
      onInputValueChange={(d) => onText(d.inputValue)}
      onValueChange={(d) => {
        const file = files.find((f) => f.id === d.value[0]);
        if (file) toggle(file);
      }}
    >
      <PaletteInput placeholder={files.length === 0 ? "No files in your connections yet" : SEARCH} />
      {!bare && (
        <>
          <CommandContent>
            <CommandEmpty>No results found.</CommandEmpty>
            <CommandList>
              {collection.group().map(([group, items]) => (
                <CommandGroup heading={group} key={group}>
                  {items.map((file) => {
                    const Icon = selected.has(file.id) ? Check : file.vocabulary ? BookMarked : FileText;
                    return (
                      <CommandItem item={file} key={file.id}>
                        <Icon aria-label={selected.has(file.id) ? "Added" : undefined} aria-hidden={!selected.has(file.id)} className={selected.has(file.id) ? "text-primary" : undefined} />
                        <span className="min-w-0 flex-1 truncate font-mono text-xs">{split(file.id).path}</span>
                        <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
                          <FormatByte value={file.size} />
                        </span>
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              ))}
            </CommandList>
          </CommandContent>
          <CommandFooter>
            <span className="flex items-center gap-1.5">
              <Kbd>↵</Kbd> to add or remove
            </span>
            <Button onClick={closePalette} size="sm">
              Done{selected.size > 0 ? ` · ${selected.size}` : ""}
            </Button>
          </CommandFooter>
        </>
      )}
    </Command>
  );
}
