"use client";

import { useMemo, useState } from "react";
import { ArrowRight, FileInput, Plus } from "lucide-react";
import {
  Avatar,
  AvatarFallback,
  Badge,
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
import { useThumbnail, useVisits } from "@/lib/recents";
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
 * The workspace as a way into Discover, measured by how soon someone is exploring a graph: the graph
 * they were last exploring, one click from where they left it; the workspace's graphs as cards that
 * open in Discover; and the public examples for a workspace with nothing of its own yet. After
 * Notion's *Jump back in*, Vercel's project cards and Linear's views.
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

  // The graph last explored here, or else the newest that can be.
  const resume = useMemo(() => {
    const byId = new Map(graphs.map((g) => [g.id, g]));
    const visited = visits.map((v) => byId.get(v.id)).find((g) => g?.status === "completed");
    return visited ?? graphs.find((g) => g.status === "completed");
  }, [graphs, visits]);

  // One card a name: the newest graph of a name is the one meant. Those explored here come first.
  const cards = useMemo(() => {
    const opened = new Map(visits.map((v, i) => [v.id, i]));
    const seen = new Set<string>();
    const latest = graphs.filter((g) => {
      const key = name(g);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const shown =
      filter === "mine"
        ? latest.filter((g) => g.owner.id === me)
        : filter === "failed"
          ? latest.filter((g) => g.status === "failed")
          : [...latest].sort((a, b) => (opened.get(a.id) ?? Infinity) - (opened.get(b.id) ?? Infinity));
    return shown.filter((g) => g.id !== resume?.id).slice(0, CARDS);
  }, [graphs, visits, filter, me, resume]);

  return (
    <>
      {resume && <Resume graph={resume} />}

      <section className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="font-medium">Start with an example</h2>
          <span className="text-muted-foreground text-xs">Public data, ready to explore in one click</span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {EXAMPLES.map((example) => (
            <ExampleCard example={example} graph={builtFrom(example, graphs)} key={example.connection} />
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
          <p className="rounded-xl border border-dashed p-8 text-center text-muted-foreground text-sm">
            {filter === "failed" ? "Nothing has failed." : `No ${lower(WORDS.graphs)} here yet.`}
          </p>
        )}
      </section>

    </>
  );
}

/** The canvas as it was last left in Discover, or a constellation of its own for a graph not opened here. */
function Picture({ graph, className, fallback }: { graph: Graph; className?: string; fallback?: React.ReactNode }) {
  const picture = useThumbnail(graph.id);
  return (
    <div className={`relative overflow-hidden bg-muted/40 ${className ?? ""}`}>
      {picture ? (
        // eslint-disable-next-line @next/next/no-img-element -- a data URL this browser kept
        <img alt="" className="size-full object-cover" src={picture} />
      ) : (
        (fallback ?? <Constellation seed={graph.id} />)
      )}
    </div>
  );
}

/** A small random number source, the same for the same seed. */
function seeded(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

/** A graph drawn from the graph's id: the same picture every time, until Discover keeps a real one. */
function Constellation({ seed }: { seed: string }) {
  const { nodes, links } = useMemo(() => {
    const random = seeded(seed);
    const nodes = Array.from({ length: 40 }, () => {
      const a = random() * Math.PI * 2;
      const r = Math.sqrt(random()) * 34;
      return { x: 50 + Math.cos(a) * r * 1.6, y: 50 + Math.sin(a) * r, c: 1 + Math.floor(random() * 3), s: 0.5 + random() * 1.1 };
    });
    const links = nodes.flatMap((n, i) =>
      nodes
        .map((m, j) => ({ j, d: (m.x - n.x) ** 2 + (m.y - n.y) ** 2 }))
        .filter(({ j }) => j > i)
        .sort((a, b) => a.d - b.d)
        .slice(0, 2)
        .map(({ j }) => [i, j] as const),
    );
    return { nodes, links };
  }, [seed]);
  return (
    <svg aria-hidden className="size-full bg-[radial-gradient(var(--border)_1px,transparent_1px)] [background-size:14px_14px]" preserveAspectRatio="xMidYMid slice" viewBox="0 0 100 100">
      {links.map(([a, b]) => (
        <line key={`${a}-${b}`} stroke="var(--muted-foreground)" strokeOpacity={0.35} strokeWidth={0.25} x1={nodes[a].x} x2={nodes[b].x} y1={nodes[a].y} y2={nodes[b].y} />
      ))}
      {nodes.map((n, i) => (
        <circle cx={n.x} cy={n.y} fill={`var(--chart-${n.c})`} fillOpacity={0.85} key={i} r={n.s} />
      ))}
    </svg>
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

/** The graph last explored here: its picture, what it holds, and the way back in. */
function Resume({ graph }: { graph: Graph }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="font-medium text-muted-foreground text-xs uppercase tracking-wide">Continue exploring</h2>
      <div className="grid overflow-hidden rounded-xl border bg-card md:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)]">
        <Link aria-label={`Explore ${name(graph)}`} className="block" href={exploreHref(graph)}>
          <Picture className="aspect-[16/9] w-full md:aspect-auto md:h-60" graph={graph} />
        </Link>
        <div className="flex min-w-0 flex-col gap-3 border-t p-4 md:border-t-0 md:border-l">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-1">
              <h3 className="line-clamp-2 font-semibold text-lg leading-snug">
                <Link className="hover:underline" href={exploreHref(graph)}>
                  {name(graph)}
                </Link>
              </h3>
              <Sources graph={graph} />
            </div>
            <span className="shrink-0">
              <Status graph={graph} />
            </span>
          </div>
          <Boundary fallback={<Skeleton className="h-28 w-full" />}>
            <GraphProvider graphId={graph.id}>
              <Holds graph={graph} />
            </GraphProvider>
          </Boundary>
          <div className="mt-auto">
            <Byline graph={graph} />
          </div>
        </div>
      </div>
    </section>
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
      <div className="flex flex-wrap gap-1.5">
        {types.slice(0, TYPES_SHOWN).map((t, i) => (
          <span className="inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs" key={t.type}>
            <span className="size-2 rounded-full" style={{ background: `var(--chart-${(i % 8) + 1})` }} />
            {t.type}
            <span className="font-medium tabular-nums">
              <FormatNumber notation="compact" value={t.count} />
            </span>
          </span>
        ))}
        {types.length > TYPES_SHOWN && (
          <span className="rounded-md border px-2 py-0.5 text-muted-foreground text-xs">+{types.length - TYPES_SHOWN}</span>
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

function GraphCard({ graph }: { graph: Graph }) {
  return (
    <Link
      className="group flex flex-col overflow-hidden rounded-xl border bg-card transition-colors hover:border-foreground/25"
      href={exploreHref(graph)}
    >
      <Picture className="aspect-[2/1] w-full border-b" graph={graph} />
      <div className="flex min-w-0 flex-col gap-2 p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate font-medium">{name(graph)}</span>
          <span className="shrink-0">
            <Status graph={graph} />
          </span>
        </div>
        <Sources graph={graph} />
        <div className="flex items-center justify-between gap-2 border-t pt-2">
          <Byline graph={graph} />
          {graph.status === "completed" && (
            <span className="flex shrink-0 items-center gap-1 text-primary text-xs opacity-0 transition-opacity group-hover:opacity-100">
              {WORDS.explore}
              <ArrowRight className="size-3" />
            </span>
          )}
        </div>
      </div>
    </Link>
  );
}

function ExampleCard({ example, graph }: { example: Example; graph?: Graph }) {
  const router = useRouter();
  const build = useMutation({
    mutationFn: () => buildExample(example),
    meta: { failure: `Could not build ${example.title}`, invalidates: ["/v1/graphs"] },
    onSuccess: (href) => router.push(href),
  });
  const body = (
    <>
      {graph ? (
        <Picture
          className="h-14 w-24 shrink-0 rounded-md"
          fallback={<span className="grid size-full place-items-center text-2xl">{example.emoji}</span>}
          graph={graph}
        />
      ) : (
        <span className="grid h-14 w-24 shrink-0 place-items-center rounded-md bg-muted/40 text-2xl">{example.emoji}</span>
      )}
      <span className="flex min-w-0 flex-col gap-0.5 text-start">
        <span className="truncate font-medium text-sm">
          {example.emoji} {example.title}
        </span>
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
  const look =
    "flex items-center gap-3 rounded-xl border border-dashed p-3 transition-colors hover:border-solid hover:border-foreground/25";
  return graph ? (
    <Link className={look} href={exploreHref(graph)}>
      {body}
    </Link>
  ) : (
    <button className={look} disabled={build.isPending} onClick={() => build.mutate()} type="button">
      {body}
    </button>
  );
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
