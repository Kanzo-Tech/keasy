"use client";

import { useMemo } from "react";
import {
  Badge,
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleIndicator,
  CollapsibleTrigger,
  FormatNumber,
  SectionBody,
  SectionHeader,
  SectionRoot,
  SectionTitle,
  SectionTitleGroup,
  StatDescription,
  StatLabel,
  StatRoot,
  StatValue,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@kanzo-tech/ui";
import type { Schemas } from "@/lib/api/client";
import { GraphProvider, useAttachedGraph } from "@/lib/fossil/graph";
import { counted, formatDate, formatGraphDuration } from "@/lib/ui/format";
import { PART_TABLE_HEIGHT } from "@/lib/ui/table-heights";

/**
 * What a completed graph holds, as the graph itself says it — opened with a read credential vended
 * for the graph, and read off the `Graph` the page's other parts read (`useAttachedGraph`), its
 * vertex and edge types as the graph document and its chunks count them, so keasy asks the catalogue
 * no question of its own. Suspends while it opens; keasy keeps no copy of it.
 */
export function Overview({ graph }: { graph: Schemas["Graph"] }) {
  return (
    <GraphProvider graphId={graph.id}>
      <Holds graph={graph} />
    </GraphProvider>
  );
}

interface Held {
  name: string;
  rows: number;
  columns: { name: string; type: string }[];
}

/** A vertex type of the graph, as its graph document names it and its chunks count it. */
interface VertexType {
  name: string;
  rows: number;
}

/** An edge type of the graph: its `source` and `destination` are the vertex types it joins. */
interface EdgeTable extends VertexType {
  source: string;
  destination: string;
}

const sum = (tables: { rows: number }[]) => tables.reduce((n, t) => n + t.rows, 0);

function Holds({ graph }: { graph: Schemas["Graph"] }) {
  const { graph: attached } = useAttachedGraph();
  const { types, edges, held } = useMemo(() => {
    const held = new Map<string, Held>(
      attached.vertexTypes.map((t) => [t.type, { name: t.type, rows: t.count, columns: t.properties.map((p) => ({ name: p.name, type: p.type })) }]),
    );
    const types: VertexType[] = attached.vertexTypes.map((t) => ({ name: t.type, rows: t.count }));
    const edges: EdgeTable[] = attached.edgeTypes.map((e) => ({ name: e.edgeType, rows: e.count, source: e.srcType, destination: e.dstType }));
    return { types, edges, held };
  }, [attached]);

  return (
    <div className="flex flex-col gap-8">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatRoot>
          <StatLabel>Vertices</StatLabel>
          <StatValue>
            <FormatNumber notation="compact" value={sum(types)} />
          </StatValue>
          <StatDescription>{counted(types.length, "type")}</StatDescription>
        </StatRoot>
        <StatRoot>
          <StatLabel>Edges</StatLabel>
          <StatValue>
            <FormatNumber notation="compact" value={sum(edges)} />
          </StatValue>
          <StatDescription>{counted(edges.length, "relation")}</StatDescription>
        </StatRoot>
        <StatRoot>
          <StatLabel>Run took</StatLabel>
          <StatValue>{formatGraphDuration(graph) || "—"}</StatValue>
          <StatDescription>{formatDate(graph.completed_at)}</StatDescription>
        </StatRoot>
      </div>

      <Part title="Vertices">
        <Table maxHeight={PART_TABLE_HEIGHT} stickyHeader>
          <TableHeader>
            <TableRow>
              <TableHead>Type</TableHead>
              <TableHead className="w-28 text-end">Rows</TableHead>
              <TableHead className="w-28 text-end">Columns</TableHead>
              <TableHead className="w-12" />
            </TableRow>
          </TableHeader>
          {types.map((t) => (
            <Columns key={t.name} table={held.get(t.name)!} />
          ))}
        </Table>
      </Part>

      <Collapsible>
        <CollapsibleTrigger asChild>
          <Button className="-ms-2.5" variant="ghost">
            <span className="font-semibold">Edges</span>
            <span className="text-muted-foreground">{counted(edges.length, "relation")}</span>
            <CollapsibleIndicator />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="pt-3">
          <Table maxHeight={PART_TABLE_HEIGHT} stickyHeader>
            <TableHeader>
              <TableRow>
                <TableHead>Relation</TableHead>
                <TableHead>From</TableHead>
                <TableHead>To</TableHead>
                <TableHead className="w-28 text-end">Rows</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {edges.map((e) => (
                <TableRow key={`${e.source}_${e.name}_${e.destination}`}>
                  <TableCell className="font-medium">{e.name}</TableCell>
                  <TableCell>{e.source}</TableCell>
                  <TableCell>{e.destination}</TableCell>
                  <TableCell className="text-end tabular-nums">
                    <FormatNumber value={e.rows} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}


/** A vertex type's row, and under it, opened, the columns its table holds. */
function Columns({ table }: { table: Held }) {
  return (
    <Collapsible asChild>
      <TableBody>
        <TableRow>
          <TableCell className="font-medium">{table.name}</TableCell>
          <TableCell className="text-end tabular-nums">
            <FormatNumber value={table.rows} />
          </TableCell>
          <TableCell className="text-end tabular-nums">{table.columns.length}</TableCell>
          <TableCell>
            <CollapsibleTrigger asChild>
              <Button aria-label={`Columns of ${table.name}`} size="icon-sm" variant="ghost">
                <CollapsibleIndicator />
              </Button>
            </CollapsibleTrigger>
          </TableCell>
        </TableRow>
        <TableRow className="group-data-[state=closed]/collapsible:hidden">
          <TableCell className="p-0" colSpan={4}>
            <CollapsibleContent className="flex flex-wrap gap-1 px-3 py-2">
              {table.columns.map((c) => (
                <Badge className="font-normal" key={c.name} variant="secondary">
                  {c.name}
                  <span className="ml-1 text-muted-foreground">{c.type.toLowerCase()}</span>
                </Badge>
              ))}
            </CollapsibleContent>
          </TableCell>
        </TableRow>
      </TableBody>
    </Collapsible>
  );
}

function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <SectionRoot className="gap-3" fill={false}>
      <SectionHeader>
        <SectionTitleGroup>
          <SectionTitle>{title}</SectionTitle>
        </SectionTitleGroup>
      </SectionHeader>
      <SectionBody>{children}</SectionBody>
    </SectionRoot>
  );
}
