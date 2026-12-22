"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "@kanzo-tech/navigation/next";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, FileText, Import, Upload, X } from "lucide-react";
import {
  Button,
  FormatNumber,
  SectionActions,
  SectionBody,
  SectionDescription,
  SectionHeader,
  SectionRoot,
  SectionTitle,
  SectionTitleGroup,
  Spinner,
  toast,
} from "@kanzo-tech/ui";
import { engine } from "@kanzo-tech/mosaic/engine";
import { $api, connectionsQuery, http, invalidate } from "@/lib/api/client";
import { queryClient } from "@/lib/api/query-client";
import { settled } from "@/lib/api/settled";
import { storageConnections } from "@/lib/connections";
import { toastError } from "@/lib/errors";
import { host } from "@/lib/fossil/host";
import type { Structure } from "@/lib/rdf/import";
import { type GraphImport, type Read, readImport } from "@/lib/rdf/run";
import { ProblemView } from "@/components/problem-view";
import { lower, WORDS } from "@/lib/vocabulary";
import { counted } from "@/lib/ui/format";
import { startRun } from "@/app/(main)/(chrome)/graphs/[id]/_parts/use-browser-graph-runner";
import { freshFolder } from "../folder";
import { TitleInput } from "@/components/title-input";
import { AddData } from "./add-data";
import { rdfOf, upload, uploadsOf } from "./upload";

/**
 * *Import RDF*: a graph from RDF files as they are, with no program (`lib/rdf/import.ts`). The person
 * adds files from a connection, and each change reads them again — the page's engine loads them and
 * says the graph they make: its types with their classes and counts, the edge types, and what had to be decided for
 * GraphAr — names the types if they like, and imports. The import is created, submitted and run here,
 * as the assistant's build is, and the graph page takes over while it writes.
 */
export function ImportPage() {
  const router = useRouter();
  const all = settled($api.useSuspenseQuery("get", "/v1/connections"));
  const connections = useMemo(() => storageConnections(all), [all]);
  const sources = useMemo(() => connections.filter((c) => c.direction !== "sink"), [connections]);
  // Arrived from a connection just made: Add data opens on its files.
  const opening = useSearchParams().get("connection") ?? undefined;

  const [name, setName] = useState("");
  const [files, setFiles] = useState<string[]>([]);
  const [read, setRead] = useState<{ files: string[]; result: Read } | null>(null);
  const [problem, setProblem] = useState<unknown>(undefined);
  const [busy, setBusy] = useState<"reading" | "importing" | null>(null);
  const reading = useRef<AbortController | null>(null);

  // Unnamed, the graph is named for its first file: `shop.ttl` makes *Shop*.
  const stem = files[0]?.split("/").pop()?.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ") ?? "";
  const suggested = stem ? stem.charAt(0).toUpperCase() + stem.slice(1) : "Imported graph";
  const uploads = useMemo(() => uploadsOf(sources)?.name, [sources]);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(0);
  const depth = useRef(0);

  // A file dragged from the desktop anywhere on the page: put in the uploads source, and added as a file of the graph.
  const drop = async (into: string, dropped: File[]) => {
    const { rdf, other } = rdfOf(dropped);
    if (other.length > 0) {
      toast.create({ title: "Not RDF", description: `${other.map((f) => f.name).join(", ")}: Turtle, N-Triples, N-Quads or TriG only.`, type: "error" });
    }
    if (rdf.length === 0) return;
    setUploading((n) => n + rdf.length);
    try {
      const added = await upload(into, rdf);
      setFiles((held) => [...held, ...added.filter((f) => !held.includes(f))]);
      await invalidate(`/v1/connections/{name}/files`);
    } catch (err) {
      toastError(err, `Could not upload ${counted(rdf.length, "file")}`);
    } finally {
      setUploading((n) => n - rdf.length);
    }
  };
  const dragHandlers = uploads
    ? {
        onDragEnter: (e: React.DragEvent) => {
          if (!e.dataTransfer.types.includes("Files")) return;
          depth.current += 1;
          setDragging(true);
        },
        onDragLeave: () => {
          depth.current = Math.max(0, depth.current - 1);
          if (depth.current === 0) setDragging(false);
        },
        onDragOver: (e: React.DragEvent) => {
          if (e.dataTransfer.types.includes("Files")) e.preventDefault();
        },
        onDrop: (e: React.DragEvent) => {
          e.preventDefault();
          depth.current = 0;
          setDragging(false);
          void drop(uploads, [...e.dataTransfer.files]);
        },
      }
    : {};

  const toggle = (file: string) => setFiles((held) => (held.includes(file) ? held.filter((f) => f !== file) : [...held, file]));

  const spec: GraphImport = { files };
  const current = read !== null && read.files.join("\n") === files.join("\n");

  const readFiles = async () => {
    reading.current?.abort();
    const ask = new AbortController();
    reading.current = ask;
    setBusy("reading");
    setProblem(undefined);
    try {
      const page = await engine({ signal: ask.signal });
      setRead({ files, result: await readImport({ files }, { host, engine: page, signal: ask.signal }) });
    } catch (err) {
      if (!ask.signal.aborted) setProblem(err);
    } finally {
      if (reading.current === ask) setBusy(null);
    }
  };

  const importGraph = async () => {
    setBusy("importing");
    try {
      const graphName = name.trim() || suggested;
      const connections = await queryClient.fetchQuery(connectionsQuery);
      const sink = connections.find((c) => c.target.direction === "sink");
      if (!sink) throw new Error("There is no sink connection to import the graph into. Add one under Connections.");
      const { data: draft } = await http.POST("/v1/graphs", {
        body: { import: spec, name: graphName, folder: freshFolder(graphName), sink_connection: sink.name },
      });
      const id = draft!.id;
      await http.POST("/v1/graphs/{id}/submit", { params: { path: { id } }, body: {} });
      const { data: running } = await http.POST("/v1/graphs/{id}/run", { params: { path: { id } } });
      await invalidate("/v1/graphs");
      // The run outlives this page: the graph's page shows it, with its Stop.
      void startRun(running!);
      router.push(`/graphs/${id}`);
    } catch (err) {
      toastError(err, `Could not import the ${lower(WORDS.graph)}`);
      setBusy(null);
    }
  };

  // What is read is the files, nothing else.
  useEffect(() => {
    if (files.length > 0) void readFiles();
    else setRead(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [files]);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden" {...dragHandlers}>
      {dragging && (
        <div className="pointer-events-none absolute inset-2 z-20 grid place-items-center rounded-xl border-2 border-primary border-dashed bg-background/85 backdrop-blur-sm">
          <div className="flex flex-col items-center gap-2 text-center">
            <Upload className="size-8 text-primary" />
            <p className="font-medium">Drop your RDF files</p>
            <p className="text-muted-foreground text-sm">They are kept in @{uploads} and read at once.</p>
          </div>
        </div>
      )}
      <div className="flex h-14 min-w-0 shrink-0 items-center gap-2 border-b px-3">
        <Button aria-label="Back" onClick={() => router.push("/graphs")} size="icon-sm" variant="ghost">
          <ArrowLeft />
        </Button>
        <TitleInput aria-label="Name" onChange={(e) => setName(e.target.value)} placeholder={suggested} value={name} />
        <Button className="ms-auto" disabled={!current || busy !== null} onClick={importGraph} size="sm">
          {busy === "importing" ? <Spinner /> : <Import />}
          {busy === "importing" ? "Creating…" : `Create and ${lower(WORDS.explore)}`}
        </Button>
      </div>
      <main className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 p-6">
          <SectionRoot fill={false}>
            <SectionHeader>
              <SectionTitleGroup>
                <SectionTitle>RDF files</SectionTitle>
                <SectionDescription>
                  Turtle, N-Triples, N-Quads or TriG, from a connection{uploads ? " or your computer" : ""}.
                </SectionDescription>
              </SectionTitleGroup>
              <SectionActions>
                <AddData
                  onToggle={toggle}
                  onUpload={uploads ? (chosen) => void drop(uploads, chosen) : undefined}
                  opening={sources.some((c) => c.name === opening) ? opening : undefined}
                  picked={files}
                  sources={sources}
                />
              </SectionActions>
            </SectionHeader>
            <SectionBody>
              {files.length === 0 && uploading === 0 ? (
                <p className="rounded-lg border border-dashed p-8 text-center text-muted-foreground text-sm">
                  {uploads ? "Add data, or drop RDF files anywhere on this page." : "Add the files the graph is made of."}
                </p>
              ) : (
                <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
                  {files.map((file) => (
                    <li className="flex items-center gap-2 px-3 py-1.5 font-mono text-sm" key={file}>
                      <FileText aria-hidden className="size-4 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate">{file}</span>
                      <Button aria-label={`Remove ${file}`} onClick={() => toggle(file)} size="icon-sm" variant="ghost">
                        <X />
                      </Button>
                    </li>
                  ))}
                  {uploading > 0 && (
                    <li className="flex items-center gap-2 px-3 py-1.5 text-muted-foreground text-sm">
                      <Spinner />
                      Uploading {counted(uploading, "file")}…
                    </li>
                  )}
                </ul>
              )}
            </SectionBody>
          </SectionRoot>
          {problem !== undefined && <ProblemView error={problem} />}
          {busy === "reading" && (
            <p className="flex items-center gap-2 text-muted-foreground text-sm">
              <Spinner />
              Reading {counted(files.length, "file")}…
            </p>
          )}
          {read && current && busy !== "reading" && (
<StructureView structure={read.result.structure} triples={read.result.triples} />
          )}
        </div>
      </main>
    </div>
  );
}

const TYPES_SHOWN = 10;

/** What the files make, at a glance: the graph itself is read in Discover, a click away. */
function StructureView({ structure, triples }: { structure: Structure; triples: number }) {
  const types = [...structure.types].sort((a, b) => b.subjects - a.subjects);
  return (
    <div className="flex flex-col gap-3 rounded-xl border bg-card p-4">
      <p className="text-sm">
        <span className="font-medium">{counted(triples, "triple")}</span>
        <span className="text-muted-foreground">
          {" "}
          make {counted(structure.types.length, "type")} and {counted(structure.edges.length, "edge type")}.
        </span>
      </p>
      <div className="flex flex-wrap gap-1.5">
        {types.slice(0, TYPES_SHOWN).map((t, i) => (
          <span className="inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs" key={t.label}>
            <span className="size-2 rounded-full" style={{ background: `var(--chart-${(i % 8) + 1})` }} />
            {t.label}
            <span className="font-medium tabular-nums">
              <FormatNumber notation="compact" value={t.subjects} />
            </span>
          </span>
        ))}
        {types.length > TYPES_SHOWN && (
          <span className="rounded-md border px-2 py-0.5 text-muted-foreground text-xs">+{types.length - TYPES_SHOWN} more</span>
        )}
      </div>
    </div>
  );
}
