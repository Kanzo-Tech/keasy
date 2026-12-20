"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "@kanzo-tech/navigation/next";
import { useSuspenseQuery } from "@tanstack/react-query";
import { ArrowLeft, FileText, Import, X } from "lucide-react";
import {
  Button,
  Field,
  FieldLabel,
  FormatNumber,
  Input,
  SectionBody,
  SectionDescription,
  SectionHeader,
  SectionRoot,
  SectionTitle,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@kanzo-tech/ui";
import { engine } from "@kanzo-tech/mosaic/engine";
import { $api, connectionsQuery, http, invalidate } from "@/lib/api/client";
import { queryClient } from "@/lib/api/query-client";
import { settled } from "@/lib/api/settled";
import { storageConnections } from "@/lib/connections";
import { toastError } from "@/lib/errors";
import * as checker from "@/lib/fossil/checker";
import { host } from "@/lib/fossil/host";
import { EXTERNAL, formatOf, localName, type Structure } from "@/lib/rdf/import";
import { type GraphImport, type Read, readImport } from "@/lib/rdf/run";
import { ProblemView } from "@/components/problem-view";
import { lower, WORDS } from "@/lib/vocabulary";
import { counted } from "@/lib/ui/format";
import { startRun } from "@/app/(main)/(chrome)/graphs/[id]/_parts/use-browser-graph-runner";
import { freshFolder } from "../folder";
import { StudioSources } from "../studio-sources";

/**
 * *Import RDF*: a graph from RDF files as they are, with no program (`lib/rdf/import.ts`). The person
 * adds files from a connection, reads them — the page's engine loads them and says the graph they
 * make: its types with their classes and counts, the edge types, and what had to be decided for
 * GraphAr — names the types if they like, and imports. The import is created, submitted and run here,
 * as the assistant's build is, and the graph page takes over while it writes.
 */
export function ImportPage() {
  const router = useRouter();
  const all = settled($api.useSuspenseQuery("get", "/v1/connections"));
  const connections = useMemo(() => storageConnections(all), [all]);
  const sources = useMemo(() => connections.filter((c) => c.direction !== "sink"), [connections]);
  const formats = settled(useSuspenseQuery(checker.formatsQuery));

  const [name, setName] = useState("");
  const [files, setFiles] = useState<string[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [read, setRead] = useState<{ files: string[]; result: Read } | null>(null);
  const [problem, setProblem] = useState<unknown>(undefined);
  const [busy, setBusy] = useState<"reading" | "importing" | null>(null);
  const reading = useRef<AbortController | null>(null);

  const spec: GraphImport = { files, ...(Object.keys(names).length ? { names } : {}) };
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
      const graphName = name.trim() || "Imported graph";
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

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex h-14 min-w-0 shrink-0 items-center gap-2 border-b px-3">
        <Button onClick={() => router.push("/graphs/new")} size="sm" variant="ghost">
          <ArrowLeft />
          Back
        </Button>
        <Field className="w-auto" orientation="horizontal">
          <FieldLabel className="flex-none">Name</FieldLabel>
          <Input className="w-64" onChange={(e) => setName(e.target.value)} placeholder="Imported graph" size="sm" value={name} />
        </Field>
        <div className="ms-auto flex items-center gap-2">
          <Button disabled={files.length === 0 || busy !== null} onClick={readFiles} size="sm" variant="outline">
            {busy === "reading" ? "Reading…" : "Read files"}
          </Button>
          <Button disabled={!current || busy !== null} onClick={importGraph} size="sm">
            <Import />
            {busy === "importing" ? "Importing…" : "Import"}
          </Button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1">
        <aside className="w-80 shrink-0 overflow-y-auto border-e">
          <StudioSources
            action={{
              kind: "pick",
              label: "Add",
              accepts: (file) => formatOf(file.reference) !== undefined,
              onPick: (file) => setFiles((held) => (held.includes(file.reference) ? held : [...held, file.reference])),
            }}
            connections={sources}
            formats={formats}
            problem={undefined}
          />
        </aside>
        <main className="flex min-w-0 flex-1 flex-col gap-6 overflow-y-auto p-6">
          <SectionRoot>
            <SectionHeader>
              <SectionTitle>RDF files</SectionTitle>
              <SectionDescription>
                Turtle or N-Triples, from a connection. The graph keeps their IRIs, and GraphAr keeps each type&apos;s
                class.
              </SectionDescription>
            </SectionHeader>
            <SectionBody>
              {files.length === 0 ? (
                <p className="text-muted-foreground text-sm">Add the files to import from the list beside.</p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {files.map((file) => (
                    <li className="flex items-center gap-2 font-mono text-sm" key={file}>
                      <FileText aria-hidden className="size-4 text-muted-foreground" />
                      {file}
                      <Button
                        aria-label={`Remove ${file}`}
                        onClick={() => setFiles((held) => held.filter((f) => f !== file))}
                        size="icon-sm"
                        variant="ghost"
                      >
                        <X />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </SectionBody>
          </SectionRoot>
          {problem !== undefined && <ProblemView error={problem} />}
          {read && (
            <StructureView
              graphs={read.result.graphs}
              names={names}
              onRename={(from, to) => setNames((held) => ({ ...held, [from]: to }))}
              stale={!current}
              structure={read.result.structure}
              triples={read.result.triples}
            />
          )}
        </main>
      </div>
    </div>
  );
}

/** What the files make, as the import will write it; a type is renamed in place. */
function StructureView({
  structure,
  triples,
  graphs,
  names,
  onRename,
  stale,
}: {
  structure: Structure;
  triples: number;
  graphs: number;
  names: Readonly<Record<string, string>>;
  onRename: (from: string, to: string) => void;
  stale: boolean;
}) {
  const split = structure.edges.filter((e) => e.iri !== e.from);
  const grouped = structure.types.filter((t) => t.classes.length > 1);
  return (
    <SectionRoot>
      <SectionHeader>
        <SectionTitle>The graph</SectionTitle>
        <SectionDescription>
          {counted(triples, "triple")} make {counted(structure.types.length, "type")} and{" "}
          {counted(structure.edges.length, "edge type")}.{stale && " The files changed since: read them again before importing."}
        </SectionDescription>
      </SectionHeader>
      <SectionBody className="flex flex-col gap-4">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Type</TableHead>
              <TableHead>Class</TableHead>
              <TableHead className="text-end">Vertices</TableHead>
              <TableHead className="text-end">Properties</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {structure.types.map((type) => (
              <TableRow key={type.label}>
                <TableCell>
                  <Input
                    aria-label={`Name of ${type.label}`}
                    className="w-48"
                    defaultValue={names[type.label] ?? type.label}
                    onBlur={(e) => {
                      const to = e.target.value.trim();
                      if (to) onRename(type.label, to);
                    }}
                    size="sm"
                  />
                </TableCell>
                <TableCell className="font-mono text-xs">
                  {type.class ? localName(type.class) : type.label.startsWith(EXTERNAL) ? "linked to, not described" : "no class"}
                  {type.classes.length > 1 && ` + ${type.classes.length - 1} more`}
                </TableCell>
                <TableCell className="text-end">
                  <FormatNumber value={type.subjects} />
                </TableCell>
                <TableCell className="text-end">
                  <FormatNumber value={type.properties.length} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <ul className="flex flex-col gap-1 text-muted-foreground text-sm">
          {grouped.map((t) => (
            <li key={t.label}>
              {t.label} holds the subjects of {t.classes.map(localName).join(", ")}: GraphAr keeps a vertex in one type, so every
              class each one has is kept in its <code>kind</code>.
            </li>
          ))}
          {split.map((e) => (
            <li key={e.iri}>
              <code>{localName(e.from)}</code> also links {e.source} to {e.destination}: those edges are written as{" "}
              <code>{localName(e.iri)}</code>, since a predicate of a type reaches one type in GraphAr.
            </li>
          ))}
          {graphs > 0 && <li>{counted(graphs, "named graph")} are read into one graph.</li>}
        </ul>
      </SectionBody>
    </SectionRoot>
  );
}
