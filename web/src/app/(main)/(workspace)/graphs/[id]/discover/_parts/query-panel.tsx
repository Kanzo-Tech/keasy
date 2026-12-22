"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { DownloadIcon, PlayIcon, SquareIcon } from "lucide-react";
import { Button, cn, ScrollArea, Textarea } from "@kanzo-tech/ui";
import { DataTableContent, DataTablePagination, DataTableRoot, useDataTable } from "@kanzo-tech/ui/table";
import type { ColumnDef } from "@tanstack/react-table";
import { clauseSemiJoin, column, literal, onRelation, Query, sql, verbatim, type ClauseSource } from "@kanzo-tech/mosaic";
import { useMosaic } from "@kanzo-tech/analytics";
import { verticesOf } from "@kanzo-tech/graph";
import { GRAPH_KEY, useAttachedGraph } from "@/lib/fossil/graph";
import { PAGE_TABLE } from "@/lib/ui/table-heights";

/**
 * **The Query panel** — SQL typed by the reader, run on the page's one DuckDB over the attached graph,
 * in the dock beside the canvas rather than in a view of its own. Nothing leaves the browser and
 * nothing is written: a query is one read-only statement.
 *
 * The query runs over the whole graph: it is a question about the graph, not about the subset on
 * screen, and a query that read the filters it also writes would filter itself. Its answer is drawn
 * the way a SPARQL endpoint draws one, a table of bindings: a column per variable, a node as a term
 * (its IRI, shortened, which picks that node when pressed), and a literal with its type.
 *
 * The answer reaches the graph as a clause, not as a list. Every IRI column of the answer that names
 * a vertex is a `subject` the clause keeps, and the clause is `dense_id IN (SELECT dense_id FROM
 * vertices WHERE subject IN (SELECT … FROM (<the query>)))`: the reader's SQL is inside the predicate
 * and runs when the crossfilter asks, so nothing is read into the page and the canvas, the legend
 * and every chart move with it. A query that names no node draws only its table.
 *
 * *What would reverse it:* a query too slow to run inside every crossfilter update (the predicate
 * runs once per client that reads it). Then the answer's keys are read once and published as a list.
 */

/** How many rows of an answer are drawn: a larger answer is counted, not drawn. */
const MAX_ROWS = 200;

/** The statements a query may start with: every one of them only reads. */
const READ_ONLY = /^\s*(select|with|from|describe|show|summarize|explain)\b/i;

/** A node's IRI, as a binding shows one. */
const IRI = /^https?:\/\//;

/** The vertices' key, the column a clause on the canvas names. */
const KEY = GRAPH_KEY;

interface Answer {
  /** The answer's variables. */
  columns: { name: string }[];
  rows: unknown[][];
  total: number;
  ms: number;
}

/** An IRI shortened to what tells it apart: its last segment after the authority, prefixed. */
function termOf(iri: string): string {
  const url = iri.replace(IRI, "");
  const slash = url.indexOf("/");
  return slash < 0 ? url : `${url.slice(0, slash)}:…/${url.split("/").slice(-2).join("/")}`;
}

/** A literal as text: a big integer, a date or a nested value made readable. */
function textOf(value: unknown): string {
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "object" && value !== null) {
    return JSON.stringify(value, (_key, v: unknown) => (typeof v === "bigint" ? v.toString() : v));
  }
  return String(value);
}

type Arrow = Awaited<ReturnType<ReturnType<typeof useAttachedGraph>["engine"]["query"]>>;

/** All of an answer as CSV: a header, one line per row, quotes where needed, and empty for a missing value. */
function toCsv(answer: Arrow): string {
  const names = answer.schema.fields.map((field) => field.name);
  const text = (value: unknown) => {
    const s = value === null || value === undefined ? "" : textOf(value);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [names.map(text).join(",")];
  for (let i = 0; i < answer.numRows; i++) lines.push(names.map((n) => text(answer.getChild(n)?.get(i))).join(","));
  // The BOM makes Excel read accented characters correctly.
  return `\uFEFF${lines.join("\r\n")}`;
}

/** Downloads `text` as a CSV file named `name`. */
function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

const SOURCES = new WeakMap<object, ClauseSource>();

/** The Query panel's clause source on `page`, the same each time the panel mounts. */
function sourceOf(page: object): ClauseSource {
  let source = SOURCES.get(page);
  if (!source) SOURCES.set(page, (source = { reset() {} }));
  return source;
}

export function QueryPanel() {
  const { graph, engine } = useAttachedGraph();
  const { selection } = useMosaic();
  const vertices = useMemo(() => verticesOf(graph), [graph]);
  const table = graph.vertexTypes[0]?.table ?? "";
  // One publisher for the page's life, kept across the panel closing and opening: each answer
  // replaces the last clause rather than adding one beside it.
  const source = useMemo(() => sourceOf(selection), [selection]);
  const [text, setText] = useState(table ? `SELECT *\nFROM ${table}\nLIMIT 50` : "");
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const running$ = useRef<AbortController | null>(null);
  // The whole of the last answer, not only the rows drawn: what *Export* writes.
  const whole$ = useRef<Arrow | null>(null);

  // A run still out when the panel closes is given up.
  useEffect(() => () => running$.current?.abort(), []);

  /** Keep, on the canvas, the vertices whose subject `subjects` selects, labelled `label`; `null` withdraws. */
  const publish = (subjects: Query | ReturnType<typeof sql> | null, label: string) => {
    const members = subjects && Query.from(vertices.table).select(KEY).where(sql`${column("subject")} IN (${subjects})`);
    selection.update(onRelation(clauseSemiJoin(KEY, members, { source, label }), vertices));
  };

  async function run() {
    const query = text.trim().replace(/;\s*$/, "");
    if (!query) return;
    if (!READ_ONLY.test(query) || query.includes(";")) {
      setAnswer(null);
      setError("Only one read-only statement can be run: SELECT, WITH, FROM, DESCRIBE, SHOW, SUMMARIZE or EXPLAIN.");
      return;
    }
    running$.current?.abort();
    const controller = new AbortController();
    running$.current = controller;
    setRunning(true);
    setError(null);
    const started = performance.now();
    try {
      const data = await engine.query(query, { signal: controller.signal });
      whole$.current = data;
      const columns = data.schema.fields.map((field) => ({ name: field.name }));
      const shown = Math.min(data.numRows, MAX_ROWS);
      const rows = Array.from({ length: shown }, (_, i) => columns.map((c) => data.getChild(c.name)?.get(i)));
      setAnswer({ columns, rows, total: data.numRows, ms: performance.now() - started });
      // The variables that bind nodes: a column whose first value drawn is an IRI.
      const bound = columns.filter((_, j) => rows.some((row) => typeof row[j] === "string" && IRI.test(row[j] as string)));
      const subjects = bound.map((c) => `SELECT "${c.name.replace(/"/g, '""')}" FROM (${query})`).join(" UNION ");
      publish(bound.length > 0 ? sql`${verbatim(subjects)}` : null, `Query: ${bound.map((c) => `?${c.name}`).join(", ")}`);
    } catch (err: unknown) {
      if (!controller.signal.aborted) {
        whole$.current = null;
        setAnswer(null);
        publish(null, "");
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (running$.current === controller) {
        running$.current = null;
        setRunning(false);
      }
    }
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 flex-col gap-2 border-b border-border p-2">
        <Textarea
          aria-label="SQL query"
          className="h-28 resize-y font-mono text-xs"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              void run();
            }
          }}
          spellCheck={false}
          value={text}
        />
        <div className="flex items-center gap-2">
          <Button disabled={running || !text.trim()} onClick={() => void run()} size="sm">
            <PlayIcon />
            Run
          </Button>
          {running && (
            <Button onClick={() => running$.current?.abort()} size="sm" variant="ghost">
              <SquareIcon />
              Cancel
            </Button>
          )}
          <span className="text-muted-foreground text-xs">
            {answer
              ? `${answer.total} ${answer.total === 1 ? "result" : "results"}${answer.total > MAX_ROWS ? `, first ${MAX_ROWS} shown` : ""} · ${Math.round(answer.ms)} ms`
              : "Ctrl/Cmd + Enter to run"}
          </span>
          {answer && !error && (
            <Button className="ms-auto" onClick={() => whole$.current && download("query-result.csv", toCsv(whole$.current))} size="sm" variant="outline">
              <DownloadIcon />
              Export
            </Button>
          )}
        </div>
      </div>
      {error && (
        <ScrollArea className="min-h-0 flex-1">
          <pre className="whitespace-pre-wrap p-3 text-destructive text-xs">{error}</pre>
        </ScrollArea>
      )}
      {answer && !error && (
        <Bindings answer={answer} onPick={(iri) => publish(Query.select({ subject: literal(iri) }), termOf(iri))} />
      )}
    </div>
  );
}

/**
 * The answer as the library's table: the same `DataTable` parts `DetailTable` draws with, paged in the
 * browser, since an answer is at most `MAX_ROWS` rows already read. Not `DetailTable` itself: that one
 * reads a relation under the page's crossfilter, and an answer filtered by the clause it publishes
 * would shrink to the pick the moment one is made.
 */
function Bindings({ answer, onPick }: { answer: Answer; onPick: (iri: string) => void }) {
  const columns = useMemo<ColumnDef<unknown[]>[]>(
    () =>
      answer.columns.map((c, j) => ({
        id: c.name,
        accessorFn: (row) => row[j],
        header: () => <span className="font-mono">?{c.name}</span>,
        cell: ({ getValue }) => (
          <span className="block max-w-64 truncate font-mono text-xs">
            <Binding onPick={onPick} value={getValue()} />
          </span>
        ),
      })),
    [answer, onPick],
  );
  const table = useDataTable<unknown[]>({ columns, data: answer.rows, pageSize: 25 });
  return (
    <DataTableRoot className={cn(PAGE_TABLE.root, "p-3")} table={table}>
      <DataTableContent className={PAGE_TABLE.content} empty="No bindings." maxHeight={PAGE_TABLE.maxHeight} stickyHeader />
      <DataTablePagination />
    </DataTableRoot>
  );
}

/** A literal's datatype, as a binding names it: what the value arrived as. A string needs none. */
function datatypeOf(value: unknown): string | null {
  if (typeof value === "bigint" || Number.isInteger(value)) return "integer";
  if (typeof value === "number") return "decimal";
  if (typeof value === "boolean") return "boolean";
  if (value instanceof Date) return "date";
  return null;
}

/** One binding: nothing when unbound, a node as a term that picks it, a literal with its datatype. */
function Binding({ value, onPick }: { value: unknown; onPick: (iri: string) => void }) {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" && IRI.test(value)) {
    return (
      <button className="text-primary underline-offset-2 hover:underline" onClick={() => onPick(value)} title={value} type="button">
        &lt;{termOf(value)}&gt;
      </button>
    );
  }
  const text = textOf(value);
  const datatype = datatypeOf(value);
  return (
    <span title={text}>
      {datatype ? text : `"${text}"`}
      {datatype && <span className="ms-1 text-muted-foreground">^^{datatype}</span>}
    </span>
  );
}
