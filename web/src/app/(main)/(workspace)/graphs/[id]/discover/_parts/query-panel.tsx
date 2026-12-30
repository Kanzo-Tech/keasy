"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { DownloadIcon, PlayIcon, SquareIcon, SquareTerminalIcon } from "lucide-react";
import { Button, cn, DownloadTrigger, Kbd, KbdGroup, Resizable, ResizablePanel, ResizableResizeTrigger, ScrollArea, ShellFooter, useLocale } from "@kanzo-tech/ui";
import { CodeEditor } from "@kanzo-tech/ui/editor";
import { PostgreSQL, sql as sqlLanguage } from "@codemirror/lang-sql";
import { Prec } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import { DataTableContent, DataTableRoot, sortableHeader, useDataTable } from "@kanzo-tech/ui/table";
import type { ColumnDef } from "@tanstack/react-table";
import { clauseSemiJoin, column, isIn, literal, onRelation, Query, sql, verbatim, type ClauseSource } from "@kanzo-tech/mosaic";
import { useMosaic } from "@kanzo-tech/mosaic/react";
import { useGraphPrefs, verticesOf } from "@kanzo-tech/graph";
import { GRAPH_KEY, useAttachedGraph } from "@/lib/fossil/graph";
import { PAGE_TABLE } from "@/lib/ui/table-heights";
import { DockEmpty } from "./dock-empty";

/**
 * **The Query panel** — SQL typed by the reader, run on the page's one DuckDB over the attached graph,
 * in the dock beside the canvas rather than in a view of its own. Nothing leaves the browser and
 * nothing is written: a query is one read-only statement.
 *
 * It is laid out as every SQL editor is — DuckDB's UI, Supabase's, BigQuery's: the statement above,
 * where it is edited and run again, the answer under it, and a divider between that gives either the
 * room. A chat's composer under its answer is Ask's, a question asked once; a query is rewritten
 * and rerun, and in a composer it read as a chat that was not one. The field is the library's code
 * editor, as New graph's is, with SQL's grammar (PostgreSQL's dialect, the closest CodeMirror ships
 * to DuckDB's): Enter is a new line, as in any editor, and ⌘↵ runs. A type is named bare (`FROM
 * Awards`): the graph's catalog is on the engine's search path, after the page's own. *What
 * would reverse the layout:* a panel too short for both, which would put the answer in a view of its
 * own.
 *
 * The query runs over the whole graph: it is a question about the graph, not about the subset on
 * screen, and a query that read the filters it also writes would filter itself. Its answer is the
 * same table as every other in keasy, read as a person reads it, not as a store writes it: a column
 * is headed by its name with what it holds under it (text, a number, a date, or nodes), a number is
 * a figure in the page's locale, to the right, and a node is called by the column Label by chooses,
 * which picks it when pressed. A column whose name starts with `_` is the format's bookkeeping
 * (GraphAr's `_graphArVertexIndex`), not a value, and is neither drawn nor exported. SPARQL's
 * results table is the reference only for that last part: a binding to a node is a link to it.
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
  /** The answer's columns a person reads, and where each is in a row. */
  columns: { name: string; at: number }[];
  rows: unknown[][];
  /** The name each node the rows hold is called by, by its IRI; an IRI missing is called by its local name. */
  names: Map<string, string>;
  total: number;
  ms: number;
}

/** A column the format keeps for itself, like GraphAr's `_graphArVertexIndex`: not a value to read. */
const internal = (name: string) => name.startsWith("_");

/** An IRI's local name — what follows its last `#` or `/` — for a node with no name of its own. */
const localName = (iri: string) => /[^#/]+(?=[#/]*$)/.exec(iri)?.[0] ?? iri;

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
  const names = answer.schema.fields.map((field) => field.name).filter((name) => !internal(name));
  const text = (value: unknown) => {
    const s = value === null || value === undefined ? "" : textOf(value);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [names.map(text).join(",")];
  for (let i = 0; i < answer.numRows; i++) lines.push(names.map((n) => text(answer.getChild(n)?.get(i))).join(","));
  // The BOM makes Excel read accented characters correctly.
  return `\uFEFF${lines.join("\r\n")}`;
}

const SOURCES = new WeakMap<object, ClauseSource>();

/** The Query panel's clause source on `page`, the same each time the panel mounts. */
function sourceOf(page: object): ClauseSource {
  let source = SOURCES.get(page);
  if (!source) SOURCES.set(page, (source = { reset() {} }));
  return source;
}

export function QueryPanel() {
  const { name, graph, engine } = useAttachedGraph();
  const { title } = useGraphPrefs();
  const { selection } = useMosaic();
  const vertices = useMemo(() => verticesOf(graph), [graph]);
  const first = graph.vertexTypes[0]?.type ?? "";
  // One publisher for the page's life, kept across the panel closing and opening: each answer
  // replaces the last clause rather than adding one beside it.
  const source = useMemo(() => sourceOf(selection), [selection]);
  // A type by its bare name when SQL reads it so (`Awards`), quoted when it is not (`"Nobel prize"`).
  const named = /^[A-Za-z_][A-Za-z0-9_]*$/.test(first) ? first : `"${first.replace(/"/g, '""')}"`;
  const [text, setText] = useState(first ? `SELECT *\nFROM ${named}\nLIMIT 50` : "");
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const running$ = useRef<AbortController | null>(null);
  const form$ = useRef<HTMLFormElement | null>(null);
  // ⌘↵ (Ctrl+Enter elsewhere) runs, as in every SQL editor; Enter is the editor's own new line.
  const extensions = useMemo(() => {
    const submit = keymap.of([{ key: "Mod-Enter", run: () => (form$.current?.requestSubmit(), true) }]);
    return [sqlLanguage({ dialect: PostgreSQL }), Prec.highest(submit)];
  }, []);
  // The whole of the last answer, not only the rows drawn: what *Export* writes.
  const whole$ = useRef<Arrow | null>(null);

  // A run still out when the panel closes is given up.
  useEffect(() => () => running$.current?.abort(), []);

  /** Keep, on the canvas, the vertices whose subject `subjects` selects, labelled `label`; `null` withdraws. */
  const publish = (subjects: Query | ReturnType<typeof sql> | null, label: string) => {
    const members = subjects && Query.from(vertices.table).select(KEY).where(sql`${column("subject")} IN (${subjects})`);
    selection.update(onRelation(clauseSemiJoin(KEY, members, { source, label }), vertices));
  };

  /**
   * What the nodes in an answer are called: the Label by column of each, read from the page's union of
   * every vertex in one statement. A graph without that column, or a read that fails, leaves them to
   * their local names: the answer is still the answer.
   */
  async function namesOf(iris: readonly string[], signal: AbortSignal): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    if (iris.length === 0 || !title || !graph.vertexTypes.some((type) => type.properties.some((p) => p.name === title))) return names;
    try {
      const read = Query.from(vertices.table)
        .select({ subject: column("subject"), name: column(title) })
        .where(isIn(column("subject"), iris.map((iri) => literal(iri))));
      const found = await engine.query(String(read), { signal });
      for (let i = 0; i < found.numRows; i++) {
        const name = found.getChild("name")?.get(i);
        if (name !== null && name !== undefined && name !== "") names.set(String(found.getChild("subject")?.get(i)), String(name));
      }
    } catch {
      // Named by their local names.
    }
    return names;
  }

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
      // The graph's catalog on the search path, so its types read by their bare names. After the
      // page's own (`memory`), so every other statement on this engine resolves as it did before and
      // a table it creates still lands there: the setting is left in place, harmless to the rest.
      await engine.query(`SET search_path = 'memory.main,"${name.replace(/"/g, '""').replace(/'/g, "''")}".main'`, { signal: controller.signal });
      const data = await engine.query(query, { signal: controller.signal });
      whole$.current = data;
      const fields = data.schema.fields.map((field) => field.name);
      const shown = Math.min(data.numRows, MAX_ROWS);
      const rows = Array.from({ length: shown }, (_, i) => fields.map((name) => data.getChild(name)?.get(i)));
      const columns = fields.flatMap((name, at) => (internal(name) ? [] : [{ name, at }]));
      // The columns that hold nodes: one where a value drawn is an IRI.
      const bound = columns.filter(({ at }) => rows.some((row) => typeof row[at] === "string" && IRI.test(row[at] as string)));
      const iris = [...new Set(bound.flatMap(({ at }) => rows.map((row) => row[at]).filter((v): v is string => typeof v === "string" && IRI.test(v))))];
      const names = await namesOf(iris, controller.signal);
      setAnswer({ columns, rows, names, total: data.numRows, ms: performance.now() - started });
      const subjects = bound.map((c) => `SELECT "${c.name.replace(/"/g, '""')}" FROM (${query})`).join(" UNION ");
      publish(bound.length > 0 ? sql`${verbatim(subjects)}` : null, `Query: ${bound.map((c) => c.name).join(", ")}`);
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

  const said = answer
    ? `${answer.total} ${answer.total === 1 ? "result" : "results"}${answer.total > MAX_ROWS ? `, first ${MAX_ROWS} shown` : ""} · ${Math.round(answer.ms)} ms`
    : null;

  return (
    <Resizable className="min-h-0 flex-col" defaultSize={[35, 65]} orientation="vertical" panels={[{ id: "sql", minSize: 15 }, { id: "answer", minSize: 20 }]}>
      <ResizablePanel className="flex min-h-0 flex-col" id="sql">
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            if (running) running$.current?.abort();
            else void run();
          }}
          ref={form$}
        >
          <div aria-label="SQL query" className="min-h-0 flex-1 overflow-auto px-3 pt-2 text-xs" role="group">
            <CodeEditor chrome={false} extensions={extensions} lineNumbers={false} onChange={setText} placeholder="SELECT …" value={text} />
          </div>
          <div className="flex shrink-0 items-center gap-2 px-3 pt-1 pb-2 text-muted-foreground text-xs">
            Whole graph
            <KbdGroup className="ms-auto">
              <Kbd>⌘</Kbd>
              <Kbd>↵</Kbd>
            </KbdGroup>
            <Button disabled={!running && !text.trim()} size="sm" type="submit" variant={running ? "outline" : "default"}>
              {running ? <SquareIcon /> : <PlayIcon />}
              {running ? "Cancel" : "Run"}
            </Button>
          </div>
        </form>
      </ResizablePanel>
      <ResizableResizeTrigger id="sql:answer" withHandle />
      <ResizablePanel className="flex min-h-0 flex-col" id="answer">
        {error ? (
          <ScrollArea className="min-h-0 flex-1">
            <pre className="whitespace-pre-wrap p-3 text-destructive text-xs">{error}</pre>
          </ScrollArea>
        ) : answer ? (
          <>
            <Results
              answer={answer}
              onPick={(iri) => publish(Query.select({ subject: literal(iri) }), answer.names.get(iri) ?? localName(iri))}
            />
            <ShellFooter className="flex-row items-center gap-2 px-3 py-1.5 text-muted-foreground text-xs">
              {said}
              <DownloadTrigger
                asChild
                data={() => (whole$.current ? toCsv(whole$.current) : "")}
                fileName="query-result.csv"
                mimeType="text/csv;charset=utf-8"
              >
                <Button aria-label="Export as CSV" className="ms-auto" size="icon-sm" title="Export as CSV" variant="ghost">
                  <DownloadIcon />
                </Button>
              </DownloadTrigger>
            </ShellFooter>
          </>
        ) : (
          <DockEmpty icon={<SquareTerminalIcon />}>Run a query to see its rows here. Nothing leaves your browser.</DockEmpty>
        )}
      </ResizablePanel>
    </Resizable>
  );
}

/** What a column holds, from the values drawn: nodes, a number, a date, yes or no, or text. */
function kindOf(answer: Answer, at: number): "node" | "integer" | "decimal" | "date" | "boolean" | "text" {
  const value = answer.rows.map((row) => row[at]).find((v) => v !== null && v !== undefined);
  if (typeof value === "string" && IRI.test(value)) return "node";
  if (typeof value === "bigint" || Number.isInteger(value)) return "integer";
  if (typeof value === "number") return "decimal";
  if (typeof value === "boolean") return "boolean";
  if (value instanceof Date) return "date";
  return "text";
}

/**
 * The answer as the library's table: the same `DataTable` parts `DetailTable` draws with, and the
 * header every keasy table has (`sortableHeader`), scrolled rather than paged, since an answer is at most
 * `MAX_ROWS` rows already read. Not `DetailTable` itself: that one reads a relation under the page's
 * crossfilter, and an answer filtered by the clause it publishes would shrink to the pick the moment
 * one is made. The table is the panel's whole body, flush to its edges (`flush`), and a column's
 * kind is muted beside its name, on the header's one line; a figure hugs the end.
 */
function Results({ answer, onPick }: { answer: Answer; onPick: (iri: string) => void }) {
  const { locale } = useLocale();
  const figure = useMemo(() => new Intl.NumberFormat(locale, { useGrouping: "min2", maximumFractionDigits: 6 }), [locale]);
  const columns = useMemo<ColumnDef<unknown[]>[]>(
    () =>
      answer.columns.map(({ name, at }) => {
        const kind = kindOf(answer, at);
        const end = kind === "integer" || kind === "decimal";
        return {
          id: name,
          accessorFn: (row) => row[at],
          meta: { label: name },
          header: sortableHeader(
            <span className="flex items-baseline gap-1.5">
              <span className="text-foreground">{name}</span>
              <span className="font-normal text-xs">{kind}</span>
            </span>,
            { align: end ? "end" : "start" },
          ),
          cell: ({ getValue }) => (
            <span className={cn("block max-w-64 truncate text-xs", end && "text-end tabular-nums")}>
              <Value figure={figure} names={answer.names} onPick={onPick} value={getValue()} />
            </span>
          ),
        };
      }),
    [answer, figure, onPick],
  );
  // One page of every row: an answer is at most `MAX_ROWS`, which the table scrolls through under its
  // pinned header, filling the panel whatever height the divider leaves it.
  const table = useDataTable<unknown[]>({ columns, data: answer.rows, pageSize: MAX_ROWS });
  return (
    <DataTableRoot className={PAGE_TABLE.root} table={table}>
      <DataTableContent className={PAGE_TABLE.content} empty="No rows." flush maxHeight={PAGE_TABLE.maxHeight} stickyHeader />
    </DataTableRoot>
  );
}

/** One value: nothing when empty, a node by its name that picks it, a figure in the page's locale, the rest as text. */
function Value({
  value,
  names,
  figure,
  onPick,
}: {
  value: unknown;
  names: Map<string, string>;
  figure: Intl.NumberFormat;
  onPick: (iri: string) => void;
}) {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" && IRI.test(value)) {
    return (
      <Button className="h-auto p-0 text-xs" onClick={() => onPick(value)} size="sm" title={value} variant="link">
        {names.get(value) ?? localName(value)}
      </Button>
    );
  }
  const text = typeof value === "number" || typeof value === "bigint" ? figure.format(value) : textOf(value);
  return <span title={text}>{text}</span>;
}
