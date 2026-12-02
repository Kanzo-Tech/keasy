"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRightLeftIcon, ChevronDownIcon, DownloadIcon, NetworkIcon, PlayIcon, SquareIcon, TableIcon } from "lucide-react";
import { Button, Menu, MenuContent, MenuItem, MenuTrigger, ToggleGroup, ToggleGroupItem } from "@kanzo-tech/ui";
import {
  GraphCanvas,
  GraphLegend,
  GraphRoot,
  GraphToolbar,
  useGraphContext,
  useGraphPrefs,
  useGraphState,
} from "@kanzo-tech/graph";
import { clauseSemiJoin, numbers, Selection } from "@kanzo-tech/mosaic";
import { onRelation } from "@kanzo-tech/relations";
import { column, isIn, literal, Query } from "@uwdata/mosaic-sql";
import { useAttachedGraph, useGraphKey, useJoinGraph, useMappingModel, useVertices } from "@/lib/fossil/graph";
import { toastError } from "@/lib/errors";

/**
 * The Query view: SQL typed by the reader, run on the page's one DuckDB over the graph that is already
 * attached to it, the same engine the dashboard, the graph and the rules read through. Nothing leaves
 * the browser and nothing is written: a query is one read-only statement, and its answer is drawn as a
 * table of at most `MAX_ROWS` rows. The aside lists the graph's tables and columns, and a table pressed
 * there starts a query over it.
 *
 * An answer that names vertices of the graph — any IRI in it that is some vertex's `subject` — can also
 * be seen as a graph. EXPERIMENT: Query has a graph of its own, a second `GraphRoot` over the same
 * graph with its own crossfilter, opened the first time the Graph mode is used and kept for the page's
 * life, so its pick, its camera and its colours are never Graph's. The answer's vertices are published
 * into that crossfilter, in full colour among the rest greyed out, and framed.
 */

type Engine = ReturnType<typeof useAttachedGraph>["engine"];
type Answer = Awaited<ReturnType<Engine["query"]>>;

/** How many rows of an answer are drawn: a larger answer is counted, not drawn. */
const MAX_ROWS = 1000;

/** How many of an answer's IRIs are looked up as vertices: the graph of a larger answer is its first ones. */
const MAX_NODES = 5000;

/** The statements a query may start with: every one of them only reads. */
const READ_ONLY = /^\s*(select|with|from|describe|show|summarize|explain)\b/i;

interface Result {
  names: string[];
  rows: string[][];
  total: number;
  ms: number;
}

/** `name` as a quoted SQL identifier. */
function quote(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/** A cell as text: `—` for a missing value, and a big integer, a date or a nested value made readable. */
function format(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") {
    return JSON.stringify(value, (_key, v: unknown) => (typeof v === "bigint" ? v.toString() : v));
  }
  return String(value);
}

/** The value of `name` in row `i` of an answer. */
function cell(answer: Answer, name: string, i: number): unknown {
  return answer.getChild(name)?.get(i);
}


/** All of an answer as CSV: a header, one line per row, quotes where needed, and empty for a missing value. */
function toCsv(answer: Answer): string {
  const names = answer.schema.fields.map((field) => field.name);
  const text = (value: unknown) => {
    const s = value === null || value === undefined ? "" : format(value);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [names.map(text).join(",")];
  for (let i = 0; i < answer.numRows; i++) lines.push(names.map((n) => text(cell(answer, n, i))).join(","));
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

/**
 * Who publishes the answer's clause. Mosaic keeps one clause per source, so the same source for the
 * view's life makes each answer replace the last; a new one per mount would add to it.
 */
type Publisher = { reset: () => void };

/**
 * The answer's vertices on the page's graph: the canvas the Graph view draws, under the same root, which
 * filters by the Query view's crossfilter while Query is the view. The vertices are published straight
 * into that crossfilter, as a semi-join on the graph's key over `vertices` (what `usePick` publishes),
 * and never into whatever the root follows at that moment: when Query becomes the view, this canvas
 * mounts before the root has switched to Query's crossfilter, and a pick would land in the page's.
 * The camera frames them once the root keeps exactly them.
 */
function QueryGraph({
  ids,
  selection,
  graphKey,
  source,
}: {
  ids: readonly number[];
  selection: Selection;
  graphKey: string;
  source: Publisher;
}) {
  const graph = useGraphContext();
  const loaded = useGraphState((s) => s.status === "idle");
  const matching = useGraphState((s) => s.matching);

  const framed = useRef<readonly number[] | null>(null);

  useEffect(() => {
    const label = `Query: ${ids.length} ${ids.length === 1 ? "node" : "nodes"}`;
    selection.update(onRelation(clauseSemiJoin(graphKey, ids.length > 0 ? ids : null, { source, label }), "vertices"));
  }, [selection, graphKey, ids, source]);

  // Leaving the graph takes the answer's clause back, so nothing of it stays in the crossfilter unseen.
  useEffect(
    () => () => {
      selection.update(onRelation(clauseSemiJoin(graphKey, null, { source }), "vertices"));
    },
    [selection, graphKey, source],
  );

  useEffect(() => {
    if (loaded && matching === ids.length && framed.current !== ids) {
      framed.current = ids;
      graph.frame();
    }
  }, [loaded, matching, ids, graph]);

  return (
    <GraphCanvas className="absolute inset-0">
      <GraphToolbar className="absolute end-2 top-2 z-10" />
      <GraphLegend className="absolute start-2 bottom-2 z-10" />
    </GraphCanvas>
  );
}

export default function QueryView({ active }: { active: boolean }) {
  const { name, engine } = useAttachedGraph();
  // EXPERIMENT: Query's own crossfilter and its own graph, set up as the page sets up Graph's.
  const [selection] = useState(() => Selection.crossfilter());
  const mapping = useMappingModel();
  const { look, sim, placement } = useGraphPrefs();
  const [sql, setSql] = useState("");
  const [result, setResult] = useState<Result | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const [running, setRunning] = useState(false);
  const running$ = useRef<AbortController | null>(null);
  // The whole of the last answer, not only the rows drawn: what *Export* writes.
  const answer$ = useRef<Answer | null>(null);
  // How the answer is seen, and the graph's vertices it names (their global ids).
  const [mode, setMode] = useState<"table" | "graph">("table");
  // The graph is read the first time the Graph mode is used, and kept from then on.
  const [graphOpened, setGraphOpened] = useState(false);
  if (mode === "graph" && !graphOpened) setGraphOpened(true);
  const [ids, setIds] = useState<readonly number[]>([]);
  const vertices = useVertices();
  const key = useGraphKey();
  // One publisher for the view's life: it outlives the graph, which mounts again on each visit.
  const [source] = useState<Publisher>(() => ({
    reset: () => {
      // Nothing of its own to clear: the clause it published is the whole of what it shows.
    },
  }));

  // The table list's width, set by dragging (or the arrow keys on) the bar at its right edge.
  const [asideWidth, setAsideWidth] = useState(320);
  const widthWithin = (w: number) => Math.min(Math.max(w, 192), 800);

  function startResize(down: React.PointerEvent) {
    down.preventDefault();
    const [x, start] = [down.clientX, asideWidth];
    const move = (e: PointerEvent) => setAsideWidth(widthWithin(start + e.clientX - x));
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  // The graph's schema as the page already holds it: its vertex types and its edges.
  const joins = useJoinGraph();
  const nodes = useMemo(() => joins.types.filter((t) => t.of === undefined), [joins]);
  const relations = joins.edges;
  const tableOf = (table: string) => `${quote(name)}.${quote(table)}`;
  // How many nodes and edges the graph holds: each type's rows, summed — the counts the Graph view shows.
  const count = new Intl.NumberFormat("en");
  const nodeTotal = nodes.reduce((n, t) => n + (t.rows ?? 0), 0);
  const edgeTotal = relations.reduce((n, e) => n + (e.rows ?? 0), 0);

  /**
   * Writes the query that follows a relation: its source type, the relation's table and its
   * destination type, joined. GraphAr numbers each vertex within its type (`_graphArVertexIndex`) and
   * an edge table points at its two ends by those numbers, so the edge's columns are read first to
   * find which of them hold the source and the destination.
   */
  async function queryRelation(e: (typeof relations)[number]) {
    try {
      const described = await engine.query(`DESCRIBE ${tableOf(e.name)}`, { signal: new AbortController().signal });
      const names = Array.from({ length: described.numRows }, (_, i) => String(cell(described, "column_name", i)));
      const src = names.find((n) => /src/i.test(n));
      const dst = names.find((n) => /dst/i.test(n));
      if (!src || !dst) {
        setSql(`SELECT * FROM ${tableOf(e.name)} LIMIT 100`);
        return;
      }
      // A readable column of each end: its name when the type has one, its IRI otherwise.
      const shown = (type: string) =>
        nodes.find((n) => n.name === type)?.columns.some((c) => c.name === "name") ? "name" : "subject";
      const to = e.destination === e.source ? `${e.destination} (to)` : e.destination;
      setSql(
        [
          `SELECT o.${quote(shown(e.source))} AS ${quote(e.source)}, d.${quote(shown(e.destination))} AS ${quote(to)},`,
          // The two ends' IRIs, so the answer can be seen as a graph.
          `  o."subject" AS ${quote(`${e.source} IRI`)}, d."subject" AS ${quote(`${to} IRI`)}`,
          `FROM ${tableOf(e.source)} o`,
          `JOIN ${tableOf(e.name)} r ON r.${quote(src)} = o."_graphArVertexIndex"`,
          `JOIN ${tableOf(e.destination)} d ON d."_graphArVertexIndex" = r.${quote(dst)}`,
          "LIMIT 100",
        ].join("\n"),
      );
    } catch (err: unknown) {
      setResult(undefined);
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  /** The graph's vertices an answer names: every IRI in it that is some vertex's `subject`. */
  async function verticesIn(answer: Answer, signal: AbortSignal): Promise<number[]> {
    const iris = new Set<string>();
    for (const field of answer.schema.fields) {
      for (let i = 0; i < answer.numRows && iris.size < MAX_NODES; i++) {
        const value = cell(answer, field.name, i);
        if (typeof value === "string" && /^https?:\/\//.test(value)) iris.add(value);
      }
    }
    if (iris.size === 0) return [];
    const where = isIn(
      column("subject"),
      [...iris].map((iri) => literal(iri)),
    );
    return numbers(await engine.query(String(Query.from(vertices).select(key).where(where)), { signal }), key);
  }

  // A run still out when the view is left is given up.
  useEffect(() => () => running$.current?.abort(), []);

  async function run() {
    const text = sql.trim().replace(/;\s*$/, "");
    if (!text) return;
    if (!READ_ONLY.test(text) || text.includes(";")) {
      setResult(undefined);
      setError("Only one read-only statement can be run: SELECT, WITH, FROM, DESCRIBE, SHOW, SUMMARIZE or EXPLAIN.");
      return;
    }
    running$.current?.abort();
    const controller = new AbortController();
    running$.current = controller;
    setRunning(true);
    setError(undefined);
    const started = performance.now();
    try {
      const answer = await engine.query(text, { signal: controller.signal });
      answer$.current = answer;
      const names = answer.schema.fields.map((field) => field.name);
      const shown = Math.min(answer.numRows, MAX_ROWS);
      const rows = Array.from({ length: shown }, (_, i) => names.map((n) => format(cell(answer, n, i))));
      setResult({ names, rows, total: answer.numRows, ms: performance.now() - started });
      // An answer whose vertices cannot be looked up is still a table: only its Graph option is off.
      const found = await verticesIn(answer, controller.signal).catch(() => [] as number[]);
      setIds(found);
      if (found.length === 0) setMode("table");
    } catch (err: unknown) {
      if (!controller.signal.aborted) {
        answer$.current = null;
        setResult(undefined);
        setIds([]);
        setMode("table");
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (running$.current === controller) {
        running$.current = null;
        setRunning(false);
      }
    }
  }

  /**
   * Downloads the last answer as CSV, all of its rows; or, in the Graph mode, the graph's nodes it
   * names, with every column of `vertices`.
   */
  async function exportAs(what: "result" | "nodes") {
    try {
      if (what === "result") {
        if (answer$.current) download("query-result.csv", toCsv(answer$.current));
        return;
      }
      const where = isIn(
        column(key),
        ids.map((id) => literal(id)),
      );
      const nodes = await engine.query(String(Query.from(vertices).select("*").where(where)), {
        signal: new AbortController().signal,
      });
      download("query-nodes.csv", toCsv(nodes));
    } catch (err: unknown) {
      toastError(err, "The export could not be made");
    }
  }

  function cancel() {
    running$.current?.abort();
    running$.current = null;
    setRunning(false);
  }

  return (
    <div className="flex size-full min-h-0">
      <aside aria-label="Tables" className="shrink-0 overflow-auto p-2 text-xs" style={{ width: asideWidth }}>
        <details open>
          <summary className="mb-1 cursor-pointer font-medium text-sm">Node types ({nodes.length}) · {count.format(nodeTotal)} nodes</summary>
          {nodes.map((t) => (
            <details className="mb-1 ms-2" key={t.name}>
              <summary className="cursor-pointer break-all" title={t.name}>
                <TableIcon className="me-1 inline size-3" />
                {t.name}
                {t.rows !== undefined && <span className="ms-1 text-muted-foreground">{t.rows}</span>}
              </summary>
              <button
                className="ms-4 text-muted-foreground underline"
                onClick={() => setSql(`SELECT * FROM ${tableOf(t.name)} LIMIT 100`)}
                type="button"
              >
                Query this table
              </button>
              <ul className="ms-4 mt-1">
                {t.columns
                  .filter((c) => c.role !== "address")
                  .map((c) => (
                    <li className="break-all" key={c.name} title={`${c.name} · ${c.type}`}>
                      {c.name} <span className="text-muted-foreground">{c.type}</span>
                    </li>
                  ))}
              </ul>
            </details>
          ))}
        </details>
        <details className="mt-2" open>
          <summary className="mb-1 cursor-pointer font-medium text-sm">Relation types ({relations.length}) · {count.format(edgeTotal)} edges</summary>
          {relations.map((e) => (
            <div className="mb-1 ms-2" key={e.name}>
              <p className="break-all" title={e.name}>
                <ArrowRightLeftIcon className="me-1 inline size-3" />
                <span className="font-medium">{e.label ?? e.name}</span>
                {e.rows !== undefined && <span className="ms-1 text-muted-foreground">{e.rows}</span>}
              </p>
              <p className="ms-4 break-all text-muted-foreground" title={`${e.source} → ${e.destination}`}>
                {e.source} → {e.destination}
              </p>
              <button
                className="ms-4 text-muted-foreground underline"
                onClick={() => void queryRelation(e)}
                type="button"
              >
                Query this relation
              </button>
              <button
                className="ms-2 text-muted-foreground underline"
                onClick={() => setSql(`SELECT * FROM ${tableOf(e.name)} LIMIT 100`)}
                type="button"
              >
                Table
              </button>
            </div>
          ))}
        </details>
      </aside>
      <div
        aria-label="Resize the table list"
        aria-orientation="vertical"
        aria-valuemax={800}
        aria-valuemin={192}
        aria-valuenow={asideWidth}
        className="w-1 shrink-0 cursor-col-resize bg-border hover:bg-primary/50"
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") setAsideWidth((w) => widthWithin(w - 16));
          if (e.key === "ArrowRight") setAsideWidth((w) => widthWithin(w + 16));
        }}
        onPointerDown={startResize}
        role="separator"
        tabIndex={0}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 flex-col gap-2 border-b p-2">
          <textarea
            aria-label="SQL query"
            className="h-36 w-full resize-y rounded-md border bg-background p-2 font-mono text-sm"
            onChange={(e) => setSql(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void run();
              }
            }}
            placeholder={nodes[0] ? `SELECT * FROM ${tableOf(nodes[0].name)} LIMIT 20` : "SELECT …"}
            spellCheck={false}
            value={sql}
          />
          <div className="flex items-center gap-2">
            <Button disabled={running || !sql.trim()} onClick={() => void run()} size="sm">
              <PlayIcon />
              Run
            </Button>
            {running && (
              <Button onClick={cancel} size="sm" variant="ghost">
                <SquareIcon />
                Cancel
              </Button>
            )}
            <span className="text-muted-foreground text-xs">
              {result &&
                `${result.total} ${result.total === 1 ? "row" : "rows"}${result.total > MAX_ROWS ? `, first ${MAX_ROWS} shown` : ""} · ${Math.round(result.ms)} ms`}
              {!result && !running && "Ctrl/Cmd + Enter to run"}
            </span>
            {result && !error && (
              <div className="ms-auto flex items-center gap-2">
                {ids.length === 0 && <span className="text-muted-foreground text-xs">No graph nodes in this answer</span>}
                <ToggleGroup
                  aria-label="See the answer as"
                  multiple={false}
                  onValueChange={(d) => {
                    const next = d.value[0];
                    if (next === "table" || next === "graph") setMode(next);
                  }}
                  size="sm"
                  value={[mode]}
                >
                  <ToggleGroupItem value="table">
                    <TableIcon />
                    Table
                  </ToggleGroupItem>
                  <ToggleGroupItem disabled={ids.length === 0} value="graph">
                    <NetworkIcon />
                    {ids.length > 0 ? `Graph (${ids.length})` : "Graph"}
                  </ToggleGroupItem>
                </ToggleGroup>
                <Menu onSelect={({ value }) => void exportAs(value === "nodes" ? "nodes" : "result")}>
                  <MenuTrigger asChild>
                    <Button size="sm" variant="outline">
                      <DownloadIcon />
                      Export
                      <ChevronDownIcon />
                    </Button>
                  </MenuTrigger>
                  <MenuContent>
                    <MenuItem value="result">Result (CSV)</MenuItem>
                    {mode === "graph" && ids.length > 0 && <MenuItem value="nodes">Graph nodes (CSV)</MenuItem>}
                  </MenuContent>
                </Menu>
              </div>
            )}
          </div>
        </div>

        {/* EXPERIMENT: Query's own graph, opened once and kept; its canvas is drawn only while it is seen. */}
        {graphOpened && (
          <GraphRoot
            engine={engine}
            filterBy={selection}
            from={name}
            look={look}
            mapping={mapping}
            sim={sim}
            onFailure={(failure) => toastError(failure, "Query's graph could not do that")}
            {...placement}
          >
            {active && mode === "graph" && ids.length > 0 && result && !error && (
              <div className="relative min-h-0 flex-1">
                <QueryGraph graphKey={key} ids={ids} selection={selection} source={source} />
              </div>
            )}
          </GraphRoot>
        )}
        {!(active && mode === "graph" && ids.length > 0 && result && !error) && (
        <div className="min-h-0 flex-1 overflow-auto">
          {error && <pre className="whitespace-pre-wrap p-3 text-destructive text-xs">{error}</pre>}
          {result && !error && (
            <table className="w-max min-w-full border-collapse text-xs">
              <thead className="sticky top-0 bg-card">
                <tr>
                  {result.names.map((n) => (
                    <th className="border-b px-2 py-1 text-start font-medium" key={n}>
                      {n}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {result.rows.map((row, i) => (
                  <tr className="border-b" key={i}>
                    {row.map((value, j) => (
                      <td className="max-w-96 truncate px-2 py-1 align-top" key={j} title={value}>
                        {value}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        )}
      </div>
    </div>
  );
}
