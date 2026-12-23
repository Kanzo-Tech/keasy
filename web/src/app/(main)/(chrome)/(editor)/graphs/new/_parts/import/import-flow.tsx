"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "@kanzo-tech/navigation/next";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, Check, CircleAlert, FileText, Play, X } from "lucide-react";
import {
  Button,
  Editable,
  EditableArea,
  EditableInput,
  EditablePreview,
  EmptyDescription,
  EmptyHeader,
  EmptyIndicator,
  EmptyRoot,
  EmptyTitle,
  FormatByte,
  Input,
  SectionActions,
  SectionBody,
  SectionDescription,
  SectionHeader,
  SectionRoot,
  SectionTitle,
  SectionTitleGroup,
  ShellFooter,
  ShellHeader,
  Spinner,
} from "@kanzo-tech/ui";
import { type ColumnDef, DataTableContent, DataTableRoot, useDataTable } from "@kanzo-tech/ui/table";
import { engine } from "@kanzo-tech/mosaic/engine";
import { $api, http, invalidate } from "@/lib/api/client";
import { settled } from "@/lib/api/settled";
import { storageConnections } from "@/lib/connections";
import { toastError } from "@/lib/errors";
import { host } from "@/lib/fossil/host";
import { readImport } from "@/lib/rdf/run";
import { ProblemView } from "@/components/problem-view";
import { lower, WORDS } from "@/lib/vocabulary";
import { counted } from "@/lib/ui/format";
import { startRun } from "@/app/(main)/(chrome)/graphs/[id]/_parts/use-browser-graph-runner";
import { GraphOutput } from "@/components/graph-output";
import { freshFolder } from "../folder";
import { AddData } from "./add-data";

interface Picked {
  /** `@connection/path`, as the import names it. */
  reference: string;
  size: number;
}

/**
 * *Import RDF*: a graph from RDF files as they are, with no program (`lib/rdf/import.ts`). The person
 * adds files from a connection, and each change reads them again, which is what lets *Build graph*
 * go: the graph is created, submitted and run here, as the assistant's build is, and the graph page
 * takes over while it writes.
 */
export function ImportPage() {
  const router = useRouter();
  const all = settled($api.useSuspenseQuery("get", "/v1/connections"));
  const connections = useMemo(() => storageConnections(all), [all]);
  const sources = useMemo(() => connections.filter((c) => c.direction !== "sink"), [connections]);
  const sinks = useMemo(() => connections.filter((c) => c.direction === "sink"), [connections]);
  // Arrived from a connection just made: Add from a connection opens on its files.
  const opening = useSearchParams().get("connection") ?? undefined;

  const [name, setName] = useState("");
  const [picked, setPicked] = useState<Picked[]>([]);
  const [readFor, setReadFor] = useState<string | null>(null);
  const [problem, setProblem] = useState<unknown>(undefined);
  const [busy, setBusy] = useState<"reading" | "building" | null>(null);
  const [tail] = useState(Math.random);
  const reading = useRef<AbortController | null>(null);
  // The draft a refused submit left behind, for a retry to submit again rather than make another.
  const made = useRef<{ id: string; for: string } | null>(null);

  const files = useMemo(() => picked.map((p) => p.reference), [picked]);
  const key = files.join("\n");
  const current = files.length > 0 && readFor === key;

  // Unnamed, the graph is named for its first file: `shop.ttl` makes *Shop*.
  const stem = files[0]?.split("/").pop()?.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ") ?? "";
  const suggested = stem ? stem.charAt(0).toUpperCase() + stem.slice(1) : "Imported graph";
  const graphName = name.trim() || suggested;
  const [chosen, setChosen] = useState<string | null>(null);
  const sink = chosen ?? sinks[0]?.name ?? null;
  const folder = freshFolder(graphName, () => tail);

  const toggle = useCallback(
    (reference: string, size: number) =>
      setPicked((held) => (held.some((p) => p.reference === reference) ? held.filter((p) => p.reference !== reference) : [...held, { reference, size }])),
    [],
  );

  // What is read is the files, nothing else.
  useEffect(() => {
    reading.current?.abort();
    setProblem(undefined);
    if (files.length === 0) {
      setBusy(null);
      return;
    }
    const ask = new AbortController();
    reading.current = ask;
    setBusy("reading");
    void (async () => {
      try {
        await readImport({ files }, { host, engine: await engine({ signal: ask.signal }), signal: ask.signal });
        setReadFor(key);
      } catch (err) {
        if (!ask.signal.aborted) setProblem(err);
      } finally {
        if (reading.current === ask) setBusy(null);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const build = async () => {
    setBusy("building");
    try {
      if (!sink) throw new Error("There is no connection to write the graph to. Add one under Connections.");
      const asked = JSON.stringify([key, graphName, folder, sink]);
      let id = made.current?.for === asked ? made.current.id : undefined;
      if (!id) {
        const { data: draft } = await http.POST("/v1/graphs", {
          body: { import: { files }, name: graphName, folder, sink_connection: sink },
        });
        id = draft!.id;
        made.current = { id, for: asked };
      }
      await http.POST("/v1/graphs/{id}/submit", { params: { path: { id } }, body: {} });
      const { data: running } = await http.POST("/v1/graphs/{id}/run", { params: { path: { id } } });
      await invalidate("/v1/graphs");
      // The run outlives this page: the graph's page shows it, with its Stop.
      void startRun(running!);
      router.push(`/graphs/${id}`);
    } catch (err) {
      toastError(err, `Could not build the ${lower(WORDS.graph)}`);
      setBusy(null);
    }
  };

  const columns = useMemo<ColumnDef<Picked>[]>(
    () => [
      {
        id: "name",
        header: "Name",
        cell: ({ row }) => (
          <span className="inline-flex items-center gap-2 font-mono text-xs">
            <FileText aria-hidden className="size-4 text-muted-foreground" />
            {row.original.reference.replace(/^@[^/]+\//, "")}
          </span>
        ),
      },
      {
        accessorKey: "size",
        header: "Size",
        cell: ({ getValue }) => (
          <span className="text-muted-foreground tabular-nums">
            <FormatByte value={getValue<number>()} />
          </span>
        ),
      },
      {
        id: "connection",
        header: "Connection",
        cell: ({ row }) => <span className="font-mono text-muted-foreground text-xs">{/^@[^/]+/.exec(row.original.reference)?.[0]}</span>,
      },
      {
        id: "remove",
        header: () => <span className="sr-only">Remove</span>,
        cell: ({ row }) => (
          <Button aria-label={`Remove ${row.original.reference}`} onClick={() => toggle(row.original.reference, row.original.size)} size="icon-sm" variant="ghost">
            <X />
          </Button>
        ),
      },
    ],
    [toggle],
  );
  const table = useDataTable({ columns, data: picked, autoResetPageIndex: false });

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <ShellHeader className="h-14 min-w-0 flex-row items-center gap-2 px-3">
        <Button aria-label="Back" onClick={() => router.push("/graphs")} size="icon-sm" variant="ghost">
          <ArrowLeft />
        </Button>
        <Editable
          className="w-auto min-w-0 max-w-md"
          onValueChange={({ value }) => setName(value)}
          placeholder={suggested}
          translations={{ input: "Name", edit: "Rename" }}
          value={name}
        >
          <EditableArea className="w-auto">
            <EditableInput asChild>
              <Input autoComplete="off" size="sm" spellCheck={false} />
            </EditableInput>
            <EditablePreview size="sm" variant="ghost" />
          </EditableArea>
        </Editable>
        <Button className="ms-auto" disabled={!current || busy !== null} onClick={build} size="sm">
          {busy === "building" ? <Spinner /> : <Play />}
          {busy === "building" ? "Building…" : "Build graph"}
        </Button>
      </ShellHeader>
      <main className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-6">
        <SectionRoot className="gap-4" fill={false}>
          <SectionHeader>
            <SectionTitleGroup>
              <SectionTitle>RDF files</SectionTitle>
              <SectionDescription>Turtle, N-Triples, N-Quads or TriG. They become a graph as they are, with no program.</SectionDescription>
            </SectionTitleGroup>
            <SectionActions>
              <AddData
                onToggle={toggle}
                opening={sources.some((c) => c.name === opening) ? opening : undefined}
                picked={files}
                sources={sources}
              />
            </SectionActions>
          </SectionHeader>
          <SectionBody>
            {picked.length === 0 ? (
              <EmptyRoot className="rounded-lg border border-dashed p-8">
                <EmptyHeader>
                  <EmptyIndicator variant="icon">
                    <FileText />
                  </EmptyIndicator>
                  <EmptyTitle asChild>
                    <h3>No files yet</h3>
                  </EmptyTitle>
                  <EmptyDescription>
                    Add the RDF files the graph is made of, from a connection. To bring files from your computer, upload them first in
                    the connection&apos;s Files tab.
                  </EmptyDescription>
                </EmptyHeader>
              </EmptyRoot>
            ) : (
              <DataTableRoot table={table}>
                <DataTableContent<Picked> />
              </DataTableRoot>
            )}
          </SectionBody>
        </SectionRoot>
        {problem !== undefined && <ProblemView error={problem} />}
      </main>
      <ShellFooter className="h-8 flex-row items-center justify-between gap-2 px-3 text-muted-foreground text-xs">
        <span className="flex min-w-0 items-center gap-1.5 truncate">
          {files.length === 0 ? (
            "No files yet"
          ) : problem !== undefined ? (
            <>
              <CircleAlert aria-hidden className="size-3.5 shrink-0 text-destructive" />
              Could not read the files
            </>
          ) : busy === "reading" || !current ? (
            <>
              <Spinner className="size-3.5" />
              Reading {counted(files.length, "file")}…
            </>
          ) : (
            <>
              <Check aria-hidden className="size-3.5 shrink-0 text-primary" />
              {counted(files.length, "file")} read
            </>
          )}
        </span>
        <GraphOutput folder={folder} onSink={setChosen} sink={sink} sinks={sinks} />
      </ShellFooter>
    </div>
  );
}
