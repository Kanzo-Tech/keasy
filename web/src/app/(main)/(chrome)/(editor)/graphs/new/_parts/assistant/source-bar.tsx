"use client";

import { Suspense, useEffect, useEffectEvent, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useSuspenseQueries } from "@tanstack/react-query";
// eslint-disable-next-line no-restricted-imports -- `@`'s list is optional: the composer works before it, and a listing that fails is the ⌘K page's to show
import { useQueries } from "@tanstack/react-query";
import { BookMarked, Check, FileText, Plus } from "lucide-react";
import { Attachment } from "@kanzo-tech/ai";
import {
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
  /** Pick `files`, or drop them. */
  onPick: (files: readonly SourceFile[], on: boolean) => void;
  /** Drop files by id: a card's cross. */
  onDrop: (ids: readonly string[]) => void;
}

/** How many attachments a connection shows before the rest are one: *+4 more files · Nobel laureates*. */
const SHOWN = 3;

/** A file id is `<connection>:<path>`. */
const split = (id: string) => {
  const colon = id.indexOf(":");
  return { connection: id.slice(0, colon), path: id.slice(colon + 1) };
};

type Picked = ReadonlyMap<string, SourceFile>;
const connectionOf = (f: SourceFile) => split(f.id).connection;

/**
 * `picked` with each connection's vocabulary beside its data, as the picker closes or `@` names a
 * file: the two are one dataset. Not where the person picked a vocabulary of that connection
 * already, nor one they took off the row (`declined`). Ángel (2026-12-30): brought the moment a CSV
 * was pressed, it read as a second row the click had checked by mistake.
 */
export function withVocabularies(picked: Picked, every: readonly SourceFile[], declined: ReadonlySet<string>): Picked {
  const files = [...picked.values()];
  const wanting = new Set(files.filter((f) => !f.vocabulary).map(connectionOf));
  for (const f of files) if (f.vocabulary) wanting.delete(connectionOf(f));
  const brought = every.filter((f) => f.vocabulary && wanting.has(connectionOf(f)) && !declined.has(f.id));
  return brought.length === 0 ? picked : new Map([...picked, ...brought.map((f) => [f.id, f] as const)]);
}

/** `picked` less `ids`, and less the vocabulary of a connection whose data all went with them: none is left alone. */
export function without(picked: Picked, ids: readonly string[]): Picked {
  const kept = [...picked.values()].filter((f) => !ids.includes(f.id));
  const before = new Set([...picked.values()].filter((f) => !f.vocabulary).map(connectionOf));
  const after = new Set(kept.filter((f) => !f.vocabulary).map(connectionOf));
  return new Map(kept.filter((f) => !(f.vocabulary && before.has(connectionOf(f)) && !after.has(connectionOf(f)))).map((f) => [f.id, f] as const));
}

/**
 * In the composer's row above the field, after the **+**: what is picked, each an `Attachment` —
 * *awards.csv*, then *+4 more files · Nobel laureates* — with a cross (docs/design/assistant.md, *The +
 * and the file cards*). A connection's vocabulary comes with its data, as one of its own
 * by its file's name and the vocabulary's book (*shop.shex*), which the person may remove.
 */
export function SourceBar({ picked, onDrop }: Pick<SourceBarProps, "onDrop"> & { picked: readonly SourceFile[] }) {
  if (picked.length === 0) return null;
  const byConnection = new Map<string, { data: SourceFile[]; vocabulary: SourceFile[] }>();
  for (const file of picked) {
    const { connection } = split(file.id);
    const entry = byConnection.get(connection) ?? { data: [], vocabulary: [] };
    (file.vocabulary ? entry.vocabulary : entry.data).push(file);
    byConnection.set(connection, entry);
  }
  const ids = (files: readonly SourceFile[]) => files.map((f) => f.id);
  const lines = (files: readonly SourceFile[]) => <span className="whitespace-pre-line">{files.map((f) => f.reference).join("\n")}</span>;
  return (
    <span aria-label="Sources" className="contents" role="group">
      {[...byConnection].map(([connection, { data, vocabulary }]) => (
        <span className="contents" data-connection={connection} key={connection}>
          {vocabulary.length > 0 && (
            <Attachment
              data-vocabulary=""
              detail={lines(vocabulary)}
              icon={<BookMarked aria-hidden />}
              name={vocabulary.length === 1 ? vocabulary[0]!.name : `${vocabulary.length} vocabularies · ${connection}`}
              onRemove={() => onDrop(ids(vocabulary))}
            />
          )}
          {data.slice(0, SHOWN).map((file) => (
            <Attachment detail={file.reference} key={file.id} name={file.name} onRemove={() => onDrop([file.id])} />
          ))}
          {data.length > SHOWN && (
            <Attachment
              detail={lines(data.slice(SHOWN))}
              name={`+${data.length - SHOWN} more ${data.length - SHOWN === 1 ? "file" : "files"} · ${connection}`}
              onRemove={() => onDrop(ids(data.slice(SHOWN)))}
            />
          )}
        </span>
      ))}
    </span>
  );
}

/** One connection's readable files, listed once a minute at most: the ⌘K page's query and `@`'s. */
const filesQuery = (c: StorageConnection, list: SourceBarProps["list"]) => ({
  queryKey: ["assistant", "files", c.name],
  queryFn: () => filesUnder(connectionNode(c), list),
  staleTime: 60_000,
});

/**
 * Every readable file of every connection, as they arrive, for `@` in the composer to name: the same
 * listing the ⌘K page shows, not a second one. Not suspending: the composer is usable before it.
 */
export function useSourceFiles(connections: readonly StorageConnection[], list: SourceBarProps["list"]): SourceFile[] {
  const listings = useQueries({ queries: connections.map((c) => filesQuery(c, list)) });
  return useMemo(() => listings.flatMap((l) => l.data ?? []), [listings]);
}

/** Every file under `node`, listing the folders it holds as it goes. */
async function filesUnder(node: SourceBranch, list: SourceBarProps["list"]): Promise<SourceFile[]> {
  const children = await list(node);
  const nested = await Promise.all(children.map((c) => (c.kind === "file" ? [c] : filesUnder(c, list))));
  return nested.flat();
}

export type AddFilesProps = Pick<SourceBarProps, "connections" | "list" | "selected" | "onPick"> & {
  /** The page closed, by Done or esc: what is picked is complete. */
  onClose?: () => void;
};

/** The ⌘K page *Add from a connection* is: the same page Import RDF opens, over the files fossil reads. */
const PAGE = "add-from-a-connection";

/**
 * **Add from a connection**: a page of ⌘K with every file the workspace's sources hold that fossil
 * reads — data and vocabularies — in one search, grouped by connection, each checked when picked. The
 * page stays open as files are picked; **Done** closes it. Data picked brings its connection's
 * vocabulary with it: the two are one dataset.
 */
export function AddFiles({ connections, list, selected, onPick, onClose }: AddFilesProps) {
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
      {/* The + first in the row above the field, as Zed's, named by its tooltip: the field says the rest. */}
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
          <Files connections={connections} list={list} onClose={onClose} onPick={onPick} onText={setText} selected={selected} text={text} />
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
function Files({ connections, list, selected, onPick, onClose, text, onText }: AddFilesProps & Search) {
  const listings = useSuspenseQueries({ queries: connections.map((c) => filesQuery(c, list)) });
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
  // A press picks the row pressed, and only it; the vocabulary joins as the page closes.
  const toggle = (file: SourceFile) => onPick([file], !selected.has(file.id));
  const closed = useEffectEvent(() => onClose?.());
  useEffect(() => () => closed(), []);
  // The highlight is the row last pressed as well as the one the keys or the pointer moved to: a click
  // that picks without moving the pointer left it on another row, and the next Enter dropped that one.
  const [active, setActive] = useState<string | null>(null);
  // No file anywhere: the field alone says so, with no list and no foot under it.
  const bare = files.length === 0;
  return (
    // Ark's own multiple selection, held to what is picked: every picked row is checked alike, and the
    // highlight is the one row the keyboard or the pointer is on. What is typed stays as files are
    // picked (`preserve`), so the list and the highlight do not move under the person.
    <Command
      collection={collection}
      highlightedValue={active}
      inputValue={text}
      multiple
      onHighlightChange={(d) => setActive(d.highlightedValue)}
      onInputValueChange={(d) => onText(d.inputValue)}
      onValueChange={(d) => {
        const picked = new Set(d.value);
        const file = files.find((f) => picked.has(f.id) !== selected.has(f.id));
        if (!file) return;
        setActive(file.id);
        toggle(file);
      }}
      selectionBehavior="preserve"
      value={[...selected]}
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
                        <span className="min-w-0 flex-1 truncate font-mono text-xs">{file.reference.slice(group.length + 1)}</span>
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
