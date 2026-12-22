"use client";

import { Suspense, useMemo, useRef, useState } from "react";
import { createListCollection } from "@ark-ui/react/collection";
import { useSuspenseQueries } from "@tanstack/react-query";
import { Check, FileText, Plus, Upload } from "lucide-react";
import {
  Button,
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
  DialogTrigger,
  Kbd,
  Spinner,
} from "@kanzo-tech/ui";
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

/** The entry that uploads from the computer, apart from every file's reference. */
const UPLOAD = "upload:";

/**
 * *Add data*, the one door files come in through: every RDF file the workspace's sources hold, in one
 * search — the workspace palette's way, not a tree to walk — and, first, the person's own files from
 * their computer, when there is somewhere to upload them. Picking a file adds it, or takes it away
 * again; the dialog stays open so several are picked at once.
 */
export function AddData({
  sources,
  picked,
  onToggle,
  onUpload,
  opening,
}: {
  sources: readonly StorageConnection[];
  picked: readonly string[];
  onToggle: (reference: string) => void;
  /** Files chosen from the computer; unset where nothing can be uploaded. */
  onUpload?: (files: File[]) => void;
  /** A connection to open the dialog on, searching its files: the one just made. */
  opening?: string;
}) {
  const [open, setOpen] = useState(!!opening);
  const chooser = useRef<HTMLInputElement>(null);
  return (
    <CommandDialog onOpenChange={(d) => setOpen(d.open)} open={open}>
      {onUpload && (
        <input
          accept=".ttl,.nt,.nq,.trig"
          className="sr-only"
          hidden
          multiple
          onChange={(e) => {
            onUpload([...(e.target.files ?? [])]);
            e.target.value = "";
          }}
          ref={chooser}
          type="file"
        />
      )}
      <DialogTrigger asChild>
        <Button size="sm" variant={picked.length === 0 ? "default" : "outline"}>
          <Plus />
          Add data
        </Button>
      </DialogTrigger>
      <CommandDialogContent description="Search the RDF files your connections hold" title="Add data">
        <Suspense
          fallback={
            <div className="grid h-40 place-items-center">
              <Spinner className="text-muted-foreground" />
            </div>
          }
        >
          <Files
            close={() => setOpen(false)}
            initial={opening ? `@${opening}/` : ""}
            onToggle={onToggle}
            onUpload={
              onUpload &&
              (() => {
                setOpen(false);
                chooser.current?.click();
              })
            }
            picked={picked}
            sources={sources}
          />
        </Suspense>
      </CommandDialogContent>
    </CommandDialog>
  );
}

function Files({
  sources,
  picked,
  onToggle,
  onUpload,
  close,
  initial,
}: {
  sources: readonly StorageConnection[];
  picked: readonly string[];
  onToggle: (reference: string) => void;
  onUpload?: () => void;
  close: () => void;
  initial: string;
}) {
  const listings = useSuspenseQueries({
    queries: sources.map((c) => $api.queryOptions("get", "/v1/connections/{name}/files", { params: { path: { name: c.name } } })),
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
    const upload: Entry[] = onUpload ? [{ value: UPLOAD, label: "Upload from your computer…", group: "Your computer", size: 0 }] : [];
    return [...upload, ...entries].filter((e) => terms.every((t) => `${e.value} ${e.label}`.toLowerCase().includes(t)));
  }, [entries, text, onUpload]);
  const collection = useMemo(() => createListCollection({ items: found, groupBy: (e) => e.group }), [found]);

  return (
    <Command
      collection={collection}
      inputValue={text}
      onInputValueChange={(d) => setText(d.inputValue)}
      onValueChange={(d) => {
        const value = d.value[0];
        if (value === UPLOAD) onUpload?.();
        else if (value) onToggle(value);
      }}
    >
      <CommandInput placeholder="Search files in every connection, or upload your own…" />
      <CommandContent>
        <CommandEmpty>No RDF file matches “{text}”.</CommandEmpty>
        <CommandList>
          {collection.group().map(([group, items]) => (
            <CommandGroup heading={group} key={group}>
              {items.map((item) => (
                <CommandItem item={item} key={item.value}>
                  {item.value === UPLOAD ? (
                    <>
                      <Upload aria-hidden />
                      <span className="min-w-0 flex-1 truncate">{item.label}</span>
                      <span className="shrink-0 text-muted-foreground text-xs">or drop files on the page</span>
                    </>
                  ) : (
                    <>
                  {picked.includes(item.value) ? <Check aria-label="Added" className="text-primary" /> : <FileText aria-hidden />}
                  <span className="min-w-0 flex-1 truncate font-mono text-xs">{item.label}</span>
                  <span className="shrink-0 text-muted-foreground text-xs">{BYTES.format(item.size)}</span>
                    </>
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
          ))}
        </CommandList>
      </CommandContent>
      <CommandFooter>
        <span className="flex items-center gap-1.5">
          <Kbd>↵</Kbd> to add or remove
        </span>
        <Button onClick={close} size="sm">
          Done{picked.length > 0 ? ` · ${picked.length}` : ""}
        </Button>
      </CommandFooter>
    </Command>
  );
}
