"use client";

import { useMemo, useState } from "react";
import { ArrowRight, FileInput, Plus } from "lucide-react";
import {
  Avatar,
  AvatarFallback,
  Badge,
  EmptyDescription,
  EmptyRoot,
  Card,
  Button,
  FormatNumber,
  SectionActions,
  SectionBody,
  SectionDescription,
  SectionHeader,
  SectionRoot,
  SectionTitle,
  SectionTitleGroup,
  Skeleton,
  Spinner,
  Tabs,
  TabsList,
  TabsTrigger,
} from "@kanzo-tech/ui";
import { useSession } from "@kanzo-tech/auth";
import { useMutation } from "@tanstack/react-query";
import { engine } from "@kanzo-tech/mosaic/engine";
import { Link, useRouter } from "@kanzo-tech/navigation/next";
import { $api, http, type Schemas } from "@/lib/api/client";
import { storageConnections } from "@/lib/connections";
import { host } from "@/lib/fossil/host";
import { readFiles } from "@/lib/rdf/run";
import { folderSlug } from "@/app/(main)/(chrome)/(editor)/graphs/new/_parts/folder";
import { startRun } from "@/app/(main)/(chrome)/graphs/[id]/_parts/use-browser-graph-runner";
import { settled } from "@/lib/api/settled";
import { builtFrom, EXAMPLES, sourcesOf, type Example } from "@/lib/examples";
import { GraphProvider, useAttachedGraph } from "@/lib/fossil/graph";
import { hasRunningGraphs, pollWhile, STATUS } from "@/lib/graphs";
import { useVisits } from "@/lib/recents";
import { ago, formatGraphDuration, initials } from "@/lib/ui/format";
import { lower, WORDS } from "@/lib/vocabulary";
import { Boundary } from "@/components/boundary";

type Graph = Schemas["Graph"];

/** The cards the dashboard shows; the rest are a click away on the Graphs page. */
const CARDS = 3;

const name = (graph: Graph) => graph.name ?? graph.id.slice(0, 8);
const exploreHref = (graph: Graph) => (graph.status === "completed" ? `/graphs/${graph.id}/discover` : `/graphs/${graph.id}`);
const when = (graph: Graph) => graph.completed_at ?? graph.started_at ?? graph.created_at;

function greeting(hour = new Date().getHours()) {
  return hour < 12 ? "Good morning" : hour < 20 ? "Good afternoon" : "Good evening";
}

/**
 * The workspace as a way into Discover, measured by how soon someone is exploring a graph: the
 * first example large, then the other examples, each built from its own program and one click from
 * Discover; under them the workspace's own graphs. Building an example step by step is the
 * assistant's, which offers the same examples. No previews: what a card shows is read off its graph.
 */
export function Dashboard() {
  const { session, can } = useSession();
  const editor = can("editor");
  const first = (session?.user.name ?? "").split(/\s+/)[0];
  return (
    <SectionRoot className="overflow-y-auto">
      <SectionHeader scale="page">
        <SectionTitleGroup>
          <SectionDescription suppressHydrationWarning>
            {new Intl.DateTimeFormat("en", { weekday: "long", month: "long", day: "numeric" }).format(new Date())}
          </SectionDescription>
          <SectionTitle level={1} scale="page" suppressHydrationWarning>
            {greeting()}
            {first ? `, ${first}` : ""}
          </SectionTitle>
        </SectionTitleGroup>
        {editor && (
          <SectionActions>
            <Button asChild size="sm" variant="outline">
              <Link href="/graphs/new/import">
                <FileInput />
                Import RDF
              </Link>
            </Button>
            <Button asChild size="sm">
              <Link href="/graphs/new">
                <Plus />
                New {lower(WORDS.graph)}
              </Link>
            </Button>
          </SectionActions>
        )}
      </SectionHeader>
      <SectionBody className="gap-8" scale="page">
        <Boundary fallback={<DashboardSkeleton />}>
          <Body />
        </Boundary>
      </SectionBody>
    </SectionRoot>
  );
}

function DashboardSkeleton() {
  return (
    <>
      <Skeleton className="h-64 w-full rounded-xl" />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton className="h-64 rounded-xl" key={i} />
        ))}
      </div>
    </>
  );
}

function useGraphs() {
  return settled($api.useSuspenseQuery("get", "/v1/graphs", {}, { refetchInterval: pollWhile(hasRunningGraphs) }));
}

type Filter = "recent" | "mine" | "failed";

function Body() {
  const graphs = useGraphs();
  const visits = useVisits();
  const me = useSession().session?.user.id;
  const [filter, setFilter] = useState<Filter>("recent");

  const [featured, ...rest] = EXAMPLES;
  // Each example's graph, as its card opens it. A graph an example card opens is not counted again
  // among the workspace's own.
  const built = useMemo(() => new Map(EXAMPLES.map((e) => [e.connection, builtFrom(e, graphs)])), [graphs]);

  // One card a name: the newest graph of a name is the one meant. Those explored here come first.
  const cards = useMemo(() => {
    const shown = new Set([...built.values()].map((g) => g?.id));
    const opened = new Map(visits.map((v, i) => [v.id, i]));
    const seen = new Set<string>();
    const latest = graphs.filter((g) => {
      const key = name(g);
      if (seen.has(key) || shown.has(g.id)) return false;
      seen.add(key);
      return true;
    });
    const picked =
      filter === "mine"
        ? latest.filter((g) => g.owner.id === me)
        : filter === "failed"
          ? latest.filter((g) => g.status === "failed")
          : [...latest].sort((a, b) => (opened.get(a.id) ?? Infinity) - (opened.get(b.id) ?? Infinity));
    return picked.slice(0, CARDS);
  }, [graphs, visits, filter, me, built]);

  return (
    <>
      {featured && <Featured example={featured} graph={built.get(featured.connection)} />}

      <section className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="font-medium">More examples</h2>
          <span className="text-muted-foreground text-xs">Public data, built and ready to explore</span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {rest.map((example) => (
            <ExampleCard example={example} graph={built.get(example.connection)} key={example.connection} />
          ))}
        </div>
      </section>
      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <Tabs onValueChange={(d) => setFilter(d.value as Filter)} value={filter}>
            <TabsList>
              <TabsTrigger value="recent">Recent</TabsTrigger>
              <TabsTrigger value="mine">Mine</TabsTrigger>
              <TabsTrigger value="failed">Failed</TabsTrigger>
            </TabsList>
          </Tabs>
          <Button asChild size="sm" variant="ghost">
            <Link href="/graphs">
              All {lower(WORDS.graphs)}
              <ArrowRight />
            </Link>
          </Button>
        </div>
        {cards.length > 0 ? (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {cards.map((graph) => (
              <GraphCard graph={graph} key={graph.id} />
            ))}
          </div>
        ) : (
          <EmptyRoot className="border p-8 md:p-8">
            <EmptyDescription>{filter === "failed" ? "Nothing has failed." : `No ${lower(WORDS.graphs)} of your own yet.`}</EmptyDescription>
          </EmptyRoot>
        )}
      </section>
    </>
  );
}

function Status({ graph }: { graph: Graph }) {
  const status = STATUS[graph.status];
  return (
    <Badge size="sm" variant={status.variant}>
      {status.label}
    </Badge>
  );
}

function Sources({ graph }: { graph: Graph }) {
  const sources = sourcesOf(graph);
  if (sources.length === 0) return null;
  return <span className="truncate font-mono text-muted-foreground text-xs">{sources.map((s) => `@${s}`).join(" · ")}</span>;
}

function Byline({ graph }: { graph: Graph }) {
  const took = formatGraphDuration(graph);
  return (
    <span className="flex min-w-0 items-center gap-2 text-muted-foreground text-xs">
      <Avatar className="size-5">
        <AvatarFallback className="text-[10px]">{initials(graph.owner.name)}</AvatarFallback>
      </Avatar>
      <span className="truncate" suppressHydrationWarning>
        {graph.owner.name} · {ago(when(graph))}
        {took ? ` · ran in ${took}` : ""}
      </span>
    </span>
  );
}

/** A card that opens something: kanzo-ui's `Card`, the one surface a card has, and a hover that says it opens. */
const LIFT = "group transition-colors hover:border-foreground/25";

/**
 * The example the dashboard leads with, as large as the graph it opens: what that graph holds and the
 * way in, or, before it is built, the one click that builds it. No picture of it: the figures are the
 * graph's own.
 */
function Featured({ example, graph }: { example: Example; graph?: Graph }) {
  const build = useBuild(example);
  const head = (
    <div className="flex items-start justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <span className="grid size-12 shrink-0 place-items-center rounded-lg bg-muted/40 text-2xl">{example.emoji}</span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 className="truncate font-semibold text-lg leading-snug">{example.title}</h2>
          <span className="truncate text-muted-foreground text-sm">{example.blurb}</span>
        </div>
      </div>
      <span className="flex shrink-0 items-center gap-1 text-primary text-sm">
        {graph ? WORDS.explore : build.isPending ? <Spinner className="size-4" /> : "Build it"}
        {!build.isPending && <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />}
      </span>
    </div>
  );
  if (!graph)
    return (
      <Card asChild className={`${LIFT} gap-4 p-4 text-start`}>
        <button disabled={build.isPending} onClick={() => build.mutate()} type="button">
          {head}
        </button>
      </Card>
    );
  return (
    <Card asChild className={`${LIFT} gap-4 p-4`}>
      <Link href={exploreHref(graph)}>
        {head}
        <Boundary fallback={<Skeleton className="h-24 w-full" />}>
          <GraphProvider graphId={graph.id}>
            <Holds graph={graph} />
          </GraphProvider>
        </Boundary>
        <Byline graph={graph} />
      </Link>
    </Card>
  );
}

const TYPES_SHOWN = 4;

/** What the graph holds, read off the graph itself: its types and how many of each, and its edges. */
function Holds({ graph }: { graph: Graph }) {
  const { graph: attached } = useAttachedGraph();
  const types = [...attached.vertexTypes].sort((a, b) => b.count - a.count);
  const vertices = types.reduce((n, t) => n + t.count, 0);
  const edges = attached.edgeTypes.reduce((n, e) => n + e.count, 0);
  return (
    <div className="flex flex-col gap-3">
      <Mix types={types} />
      <div className="flex flex-wrap gap-1.5">
        {types.slice(0, TYPES_SHOWN).map((t, i) => (
          <Badge key={t.type} variant="outline">
            <span className="size-2 rounded-full" style={{ background: `var(--chart-${(i % 8) + 1})` }} />
            {t.type}
            <span className="font-medium tabular-nums">
              <FormatNumber notation="compact" value={t.count} />
            </span>
          </Badge>
        ))}
        {types.length > TYPES_SHOWN && (
          <Badge className="text-muted-foreground" variant="outline">
            +{types.length - TYPES_SHOWN}
          </Badge>
        )}
      </div>
      <dl className="grid grid-cols-3 gap-2">
        <Figure label="Vertices" value={<FormatNumber value={vertices} />} />
        <Figure label="Edges" value={<FormatNumber value={edges} />} />
        <Figure label="Run" value={formatGraphDuration(graph) || "—"} />
      </dl>
    </div>
  );
}

function Figure({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-lg border px-2.5 py-2">
      <dt className="truncate text-muted-foreground text-xs">{label}</dt>
      <dd className="font-semibold text-lg tabular-nums">{value}</dd>
    </div>
  );
}

/** The graph's vertex types side by side, each as wide as its share, in Discover's colors. */
function Mix({ types, className }: { types: readonly { type: string; count: number }[]; className?: string }) {
  const total = types.reduce((n, t) => n + t.count, 0) || 1;
  return (
    <div aria-hidden className={`flex h-2 w-full gap-px overflow-hidden rounded-full bg-muted ${className ?? ""}`}>
      {types.map((t, i) => (
        <span key={t.type} style={{ background: `var(--chart-${(i % 8) + 1})`, flexGrow: t.count / total, minWidth: 2 }} title={t.type} />
      ))}
    </div>
  );
}

/** A card's one line of what the graph holds: its mix of types, and how many vertices and edges. */
function Brief() {
  const { graph } = useAttachedGraph();
  const types = [...graph.vertexTypes].sort((a, b) => b.count - a.count);
  const vertices = types.reduce((n, t) => n + t.count, 0);
  const edges = graph.edgeTypes.reduce((n, e) => n + e.count, 0);
  return (
    <div className="flex flex-col gap-2">
      <Mix types={types} />
      <span className="truncate text-muted-foreground text-xs tabular-nums">
        <FormatNumber notation="compact" value={vertices} /> vertices · <FormatNumber notation="compact" value={edges} /> edges ·{" "}
        {types
          .slice(0, 3)
          .map((t) => t.type)
          .join(", ")}
        {types.length > 3 ? ` +${types.length - 3}` : ""}
      </span>
    </div>
  );
}

function GraphCard({ graph }: { graph: Graph }) {
  return (
    <Card asChild className={`${LIFT} gap-3 p-3`}>
      <Link href={exploreHref(graph)}>
      <div className="flex items-center justify-between gap-2">
        <span className="truncate font-medium">{name(graph)}</span>
        {graph.status !== "completed" && (
          <span className="shrink-0">
            <Status graph={graph} />
          </span>
        )}
      </div>
      {graph.status === "completed" ? (
        <Boundary fallback={<Skeleton className="h-7 w-full" />}>
          <GraphProvider graphId={graph.id}>
            <Brief />
          </GraphProvider>
        </Boundary>
      ) : (
        <Sources graph={graph} />
      )}
      <div className="mt-auto flex items-center justify-between gap-2 border-t pt-2">
        <Byline graph={graph} />
        {graph.status === "completed" && (
          <span className="flex shrink-0 items-center gap-1 text-primary text-xs opacity-0 transition-opacity group-hover:opacity-100">
            {WORDS.explore}
            <ArrowRight className="size-3" />
          </span>
        )}
      </div>
      </Link>
    </Card>
  );
}

function ExampleCard({ example, graph }: { example: Example; graph?: Graph }) {
  const build = useBuild(example);
  const body = (
    <>
      <span className="grid size-12 shrink-0 place-items-center rounded-lg bg-muted/40 text-2xl">{example.emoji}</span>
      <span className="flex min-w-0 flex-col gap-0.5 text-start">
        <span className="truncate font-medium text-sm">{example.title}</span>
        <span className="line-clamp-2 text-muted-foreground text-xs">{example.blurb}</span>
        <span className="flex items-center gap-1.5 text-primary text-xs">
          {graph ? `${WORDS.explore} →` : build.isPending ? (
            <>
              <Spinner className="size-3" /> Building…
            </>
          ) : (
            "Build it →"
          )}
        </span>
      </span>
    </>
  );
  return (
    <Card asChild className={`${LIFT} flex-row items-center gap-3 p-3`}>
      {graph ? (
        <Link href={exploreHref(graph)}>{body}</Link>
      ) : (
        <button disabled={build.isPending} onClick={() => build.mutate()} type="button">
          {body}
        </button>
      )}
    </Card>
  );
}

/** Builds `example` from its own program and opens what it made. */
function useBuild(example: Example) {
  const router = useRouter();
  return useMutation({
    mutationFn: () => buildExample(example),
    meta: { failure: `Could not build ${example.title}`, invalidates: ["/v1/graphs"] },
    onSuccess: (href) => router.push(href),
  });
}

/**
 * An example built in one click: its program (`mapping.fossil`, beside its data), made a graph that
 * lands in the workspace's sink, and run here — the studio's Create and the graph's Run, in a row —
 * then explored.
 */
async function buildExample(example: Example) {
  const signal = new AbortController().signal;
  const [file] = await readFiles([`@${example.connection}/mapping.fossil`], { host, engine: await engine({ signal }), signal });
  const script = new TextDecoder().decode(file!.bytes);
  const { data: listed } = await http.GET("/v1/connections");
  const sink = storageConnections(listed!).find((c) => c.direction === "sink");
  if (!sink) throw new Error("This workspace has nowhere for a graph to land yet.");
  const name = `Demo · ${example.connection}`;
  const { data: draft } = await http.POST("/v1/graphs", {
    body: { script, documents: {}, name, folder: folderSlug(name), sink_connection: sink.name },
  });
  await http.POST("/v1/graphs/{id}/submit", { params: { path: { id: draft!.id } }, body: {} });
  const { data: started } = await http.POST("/v1/graphs/{id}/run", { params: { path: { id: draft!.id } } });
  // The run is the wait the person sees as "Building…": Discover opens on the graph it made.
  const outcome = await startRun(started!);
  return outcome.status === "completed" ? `/graphs/${started!.id}/discover` : `/graphs/${started!.id}`;
}
