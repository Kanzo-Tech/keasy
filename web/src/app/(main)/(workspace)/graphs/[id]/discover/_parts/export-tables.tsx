"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronDownIcon, DownloadIcon } from "lucide-react";
import { Button, Menu, MenuContent, MenuItem, MenuTrigger } from "@kanzo-tech/ui";
import type { TableExpr } from "@kanzo-tech/mosaic";
import { JoinResolver, readOf, type Relation, type RelationRef } from "@kanzo-tech/relations";
import {
  autoDashboard,
  type DashboardSpec,
  type FieldStat,
  plotRelation,
  type TableTile,
  tileQuery,
  useChartQuery,
  useFieldStats,
  useMosaic,
} from "@kanzo-tech/ui/analytics";

/**
 * An *Export* button with a menu of the Dashboard's tables: picking one downloads its rows as CSV
 * (its columns, under the current filters, without the card's row limit). The tables come from
 * `value`, the same spec the `Dashboard` gets; without one, from the automatic layout the Dashboard
 * draws.
 */
export function ExportTables({
  relation,
  exclude,
  value,
  fileName,
  className,
}: {
  relation: Relation;
  exclude: readonly string[];
  value: DashboardSpec | undefined;
  fileName: string;
  className?: string;
}) {
  const { joins, selection } = useMosaic();
  const read = useMemo(() => readOf(joins, relation), [joins, relation]);
  const { fields, columns } = useFieldStats(relation, { exclude });
  // What the Dashboard reads (see `plotRelation`).
  const readable = useMemo(
    () => (fields && columns ? plotRelation(read.table, { fields, columns }) : null),
    [fields, columns, read],
  );
  const tables = useMemo(
    () =>
      readable
        ? (value ?? autoDashboard(readable.fields)).tiles.filter((t): t is TableTile => t.kind === "table")
        : [],
    [readable, value],
  );
  // The table being downloaded, if any.
  const [asked, setAsked] = useState<TableTile | null>(null);
  if (!readable || tables.length === 0) return null;

  const resolver = selection.resolver instanceof JoinResolver ? selection.resolver : undefined;
  const titleOf = (tile: TableTile) =>
    tile.title ?? (tables.length > 1 ? `Rows ${tables.indexOf(tile) + 1}` : "Rows");
  // A table with columns the relation no longer has cannot be read (its card says so).
  const broken = (tile: TableTile) =>
    "missing" in tileQuery(readable.table, tile, { fields: readable.fields, relation: read.relation, resolver });

  return (
    <>
      <Menu onSelect={({ value: id }) => setAsked(tables.find((t) => t.id === id) ?? null)}>
        <MenuTrigger asChild>
          <Button className={className} disabled={asked !== null} size="sm" variant="outline">
            <DownloadIcon />
            Export
            <ChevronDownIcon />
          </Button>
        </MenuTrigger>
        <MenuContent>
          {tables.map((tile) => (
            <MenuItem disabled={broken(tile)} key={tile.id} value={tile.id}>
              {titleOf(tile)}
              {/* Its columns, to tell apart tables with the same name. */}
              <span className="ms-auto max-w-56 truncate ps-4 text-muted-foreground text-xs">
                {tile.columns.join(", ")}
              </span>
            </MenuItem>
          ))}
        </MenuContent>
      </Menu>
      {asked ? (
        <DownloadTable
          fields={readable.fields}
          fileName={tables.length > 1 ? `${fileName}-${titleOf(asked)}` : fileName}
          onDone={() => setAsked(null)}
          relation={read.relation}
          resolver={resolver}
          table={readable.table}
          tile={asked}
        />
      ) : null}
    </>
  );
}

/**
 * Downloads the rows of a table and notifies when done. Only exists while downloading: upon appearing,
 * it launches the query (the same rows as the card, without its row limit) with the current filters.
 */
function DownloadTable({
  tile,
  table,
  fields,
  relation,
  resolver,
  fileName,
  onDone,
}: {
  tile: TableTile;
  table: TableExpr;
  fields: readonly FieldStat[];
  relation: RelationRef | null;
  resolver: JoinResolver | undefined;
  fileName: string;
  onDone: () => void;
}) {
  const { rows } = useChartQuery({
    relation,
    deps: [JSON.stringify(tile)],
    query: (filter) => {
      const query = tileQuery(table, tile, { fields, relation, resolver, filter, limit: Number.MAX_SAFE_INTEGER });
      return "missing" in query ? null : query.rows;
    },
  });

  useEffect(() => {
    if (rows === null) return;
    download(`${fileName.replace(/[^\w.-]+/g, "_")}.csv`, toCsv(tile.columns, rows));
    onDone();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows]);

  return null;
}

/** The rows as CSV: header, one line per row, and quotes where needed. */
function toCsv(columns: readonly string[], rows: readonly Record<string, unknown>[]): string {
  const cell = (value: unknown) => {
    if (value === null || value === undefined) return "";
    const text =
      value instanceof Date ? value.toISOString() : typeof value === "bigint" ? value.toString() : String(value);
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const lines = [columns.map(cell).join(","), ...rows.map((row) => columns.map((c) => cell(row[c])).join(","))];
  // The BOM makes Excel read accented characters correctly.
  return `\uFEFF${lines.join("\r\n")}`;
}

/** Downloads `text` as a file named `name`. */
function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}