"use client";

import dynamic from "next/dynamic";
import { createContext, use, useEffect, useRef, useState } from "react";
import {
  BarChart3Icon,
  DatabaseIcon,
  InfoIcon,
  MessageCircleIcon,
  NetworkIcon,
  Settings2Icon,
  XIcon,
} from "lucide-react";
import {
  GraphCanvas,
  GraphCounts,
  GraphLegend,
  GraphRoot,
  GraphStatus,
  GraphToolbar,
  useGraphPrefs,
  useGraphState,
  verticesOf,
} from "@kanzo-tech/graph";
import type { Pattern } from "@kanzo-tech/graphar";
import {
  ChartTimeline,
  FilterBar,
  MosaicClients,
  TileEditorAside,
  useMosaic,
  useTileEditorOpen,
} from "@kanzo-tech/analytics";
import {
  Button,
  Resizable,
  ResizablePanel,
  ResizableResizeTrigger,
  ShellAside,
  ShellBody,
  ShellDockItem,
  ShellDockSwitcher,
  ShellFooter,
  ShellMain,
  Show,
  SidebarIntent,
  Skeleton,
  Spinner,
  ToggleGroup,
  ToggleGroupItem,
  useSidebar,
} from "@kanzo-tech/ui";
import type { AnswerAdded } from "@kanzo-tech/ai/data";
import { HeaderEnd } from "@/app/(main)/_parts/header-end";
import { AskPanel } from "./_parts/ask-panel";
import { DashboardStoreProvider } from "./_parts/dashboard-store";
import { GraphProvider, useAttachedGraph } from "@/lib/fossil/graph";
import { GraphInfo } from "./_parts/graph-info";
import { GraphSettings } from "./_parts/graph-settings";
import { QueryPanel } from "./_parts/query-panel";
import { RulesBadge } from "./_parts/rules-badge";
import { useDiscoverState, type PanelId, type ViewId } from "./_parts/discover-url";
import { Boundary } from "@/components/boundary";
import { usePreloadModel } from "@/lib/ai";
import { ProblemView } from "@/components/problem-view";
import { toastError } from "@/lib/errors";
import { capture, remember, visit } from "@/lib/recents";

/**
 * Discovery, composed as kanzo-ui's `workspace` showcase: the header picks what `ShellMain` shows
 * (Graph · Dashboard), the footer's `ShellDockSwitcher` picks which panel the dock holds (Info · Ask ·
 * Query · Settings) and collapses it when the active icon is pressed again. Both views and every panel read
 * one graph and the page's one selection, so a lasso on the canvas filters the dashboard and a rule shown from
 * the rules' badge lights the canvas. `FilterBar`, under the header, is every clause on the page and
 * the dashboard's filters, in either view, without a readout, and ends with the rules' badge. The
 * saved dashboard is the page's (`./_parts/dashboard-store`), because the Ask panel adds answers to
 * it. A dashboard tile is edited in the Format aside at the body's end edge, beside the dock rather
 * than in it, so the panel the reader had open stays open. The view and the dock's panel are the
 * URL's (`./_parts/discover-url`), so a link opens the page as it was left; writing them replaces the
 * URL in place, and neither view is remounted by it.
 */

// vgplot evaluated during the prerender is a TDZ, so the dashboard loads client-only.
const DashboardView = dynamic(() => import("./_parts/dashboard-view"), {
  ssr: false,
  loading: () => <Skeleton className="h-full w-full" />,
});

const PANELS = [
  { id: "info", label: "Info", icon: InfoIcon },
  { id: "ask", label: "Ask", icon: MessageCircleIcon },
  { id: "query", label: "Query", icon: DatabaseIcon },
  { id: "settings", label: "Settings", icon: Settings2Icon },
] as const satisfies readonly { id: PanelId; label: string; icon: React.ComponentType }[];

const PANEL_BODY: Record<PanelId, React.ComponentType> = {
  info: GraphInfo,
  ask: AskPanel,
  query: QueryPanel,
  settings: GraphSettings,
};

const VIEWS = [
  { id: "graph", label: "Graph", icon: NetworkIcon },
  { id: "dashboard", label: "Dashboard", icon: BarChart3Icon },
] as const satisfies readonly { id: ViewId; label: string; icon: React.ComponentType }[];

export default function DiscoverPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  // The model Ask runs on starts downloading as the graph opens, not as its panel does.
  usePreloadModel();
  // Opening the graph is the one door: a missing graph (404), one that has not completed (409) and an
  // unreadable output all fail it, and the boundary shows that failure in place of the workspace.
  return (
    <>
      {/* Discovery is judged at full width: the sidebar collapses while it is shown, and the
          person's own preference returns when they leave. */}
      <SidebarIntent collapsed />
      <Boundary
        fallback={
          <ShellMain className="items-center justify-center">
            <Spinner className="text-muted-foreground" />
          </ShellMain>
        }
        frame={(failure) => <ShellMain className="p-4">{failure}</ShellMain>}
      >
        <GraphProvider graphId={id}>
          <Workspace id={id} />
        </GraphProvider>
      </Boundary>
    </>
  );
}

/**
 * What the graph last failed with, as it was thrown: fossil's `FossilError` for a read, kanzo-ui's
 * `GraphError` (`graph/no-webgl`, `graph/context-lost`, `graph/nothing-to-draw`, …) for its own.
 */
const GraphFailure = createContext<unknown>(undefined);

/**
 * The canvas as it was left, kept for the dashboard's card of this graph (`lib/recents`). Not taken
 * on the way out: the canvas has been torn down by then.
 */
function useCanvasPicture(id: string) {
  const root = useRef<HTMLDivElement>(null);
  const drawn = useGraphState((s) => s.status === "idle");
  const settled = useGraphState((s) => s.motion === "settled");
  useEffect(() => {
    if (!drawn) return;
    const take = () => {
      const picture = root.current && capture(root.current);
      if (picture) remember(id, picture);
    };
    // While the layout still moves, every few seconds, so leaving early still leaves a picture;
    // once it rests, that picture.
    const first = setTimeout(take, settled ? 600 : 2000);
    const every = settled ? undefined : setInterval(take, 5000);
    return () => {
      clearTimeout(first);
      clearInterval(every);
    };
  }, [id, drawn, settled]);
  return root;
}

/** The Graph view: the canvas, its toolbar and legend, and what it failed with. */
function GraphRegion({ id }: { id: string }) {
  const failed = useGraphState((s) => s.status === "failed");
  const failure = use(GraphFailure);
  const picture = useCanvasPicture(id);
  return (
    <div className="absolute inset-0" ref={picture}>
    <GraphCanvas className="absolute inset-0">
      <GraphToolbar className="absolute end-2 top-2 z-10" />
      <GraphLegend className="absolute start-2 bottom-2 z-10" />
      <Show when={failed && failure !== undefined}>
        <div className="absolute inset-0 z-20 grid place-items-center p-6">
          <ProblemView className="w-full max-w-xl" error={failure} />
        </div>
      </Show>
    </GraphCanvas>
    </div>
  );
}

/**
 * The Dashboard view's aside for its tile editor — draw.io's Format panel, shown while a tile is
 * edited and the dashboard is the view. It stays mounted, hidden, because a page without a
 * `TileEditorAside` offers no editing, and because the draft is the hidden dashboard's: Graph view
 * hides the editor with its board, and Dashboard brings both back as they were. A phone draws it
 * over the view.
 */
function FormatAside({ shown }: { shown: boolean }) {
  const { isMobile } = useSidebar();
  return (
    // `z-10` over the overlay's `z-5`: a table tile's sticky header in the view is `z-10` too, and
    // the aside comes after it.
    <ShellAside aria-label="Format" className="z-10 bg-card" hidden={!(useTileEditorOpen() && shown)} overlay={isMobile} side="end" width={352}>
      <TileEditorAside />
    </ShellAside>
  );
}

/** The footer: where the graph is, and how much of it is drawn. */
function DiscoverFooter() {
  return (
    <span className="flex min-w-0 items-center gap-2 px-1 text-muted-foreground text-xs">
      <GraphStatus />
      <GraphCounts className="truncate" />
    </span>
  );
}

function Workspace({ id }: { id: string }) {
  const { graph } = useAttachedGraph();
  useEffect(() => visit(id), [id]);
  const { engine, selection } = useMosaic();
  const { look, sim, placement, title, timeline: chosen } = useGraphPrefs();
  // The timeline's column is a preference, kept across graphs: `birthday`, chosen on the Nobel graph,
  // is still chosen on the flights graph, which has no such column, and its count failed with a
  // Binder Error. Settings → Timeline already offers only this graph's columns and shows a stored
  // one it lacks as None (`resolvePref`: a value not offered falls back); the strip reads it the same
  // way. What would reverse it: `useGraphPrefs` resolving `time-by` against the graph, in kanzo-ui.
  const timeline = graph.vertexTypes.some((type) => type.properties.some((p) => p.name === chosen)) ? chosen : "";
  // The dashboard's pattern: the graph's first vertex type, named as `RelationPicker` names a root
  // (`person` for `Person`), until the reader picks another.
  const [relation, setRelation] = useState<Pattern>(() => {
    const type = graph.vertexTypes[0]?.type ?? "";
    return [{ as: type.charAt(0).toLowerCase() + type.slice(1), type }];
  });
  const [{ view, panel }, setDiscover] = useDiscoverState();
  const panelOpen = panel !== "none";
  // The dock's width while it is open; closed, it collapses to nothing and the main region stays
  // mounted where it is, so the dashboard keeps what the reader filtered. A third of the page to
  // start: at 28% a laptop's dock cut Info's tiles and Settings' cards to a narrow column.
  const [sizes, setSizes] = useState([66, 34]);
  const [failure, setFailure] = useState<unknown>(undefined);
  // The tile *Open on the dashboard* last asked to see, brought into view once the Dashboard draws it.
  const [shown, setShown] = useState<AnswerAdded | undefined>(undefined);

  const ActiveBody = panelOpen ? PANEL_BODY[panel] : undefined;
  const activeLabel = PANELS.find((p) => p.id === panel)?.label ?? "";

  return (
    <GraphFailure value={failure}>
    <DashboardStoreProvider
      // The dock stays as it is, unlike the view switch, which closes it: the reader came from Ask.
      onOpen={(added) => {
        setRelation(added.pattern);
        setDiscover({ view: "dashboard" });
        setShown(added);
      }}
    >
    <GraphRoot
      engine={engine}
      filterBy={selection}
      graph={graph}
      look={look}
      sim={sim}
      title={title}
      onFailure={(error) => {
        // A canvas that cannot draw shows why in its own region; a selection or search that failed
        // leaves the graph drawn, so the toast is where it is said.
        setFailure(error);
        toastError(error, "The graph could not do that");
      }}
      {...placement}
    >
      <HeaderEnd>
        {/* Switching to the dashboard closes the dock: a dashboard is judged at full width. Reopen it
            from the footer strip. */}
        <ToggleGroup
          aria-label="View"
          multiple={false}
          onValueChange={(d) => {
            const next = d.value[0] as ViewId | undefined;
            if (!next) return;
            setDiscover(next === "graph" ? { view: next } : { view: next, panel: "none" });
          }}
          size="sm"
          spacing={2}
          value={[view]}
        >
          {VIEWS.map((v) => (
            <ToggleGroupItem key={v.id} value={v.id}>
              <v.icon />
              {v.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </HeaderEnd>

      {/* The dashboard's filters stay in the bar to change in either view: the dashboard filters the
          graph while it is hidden. Its readout is the page's one count, of what the view shows: the
          vertices in the Graph view, the dashboard's relation in the Dashboard view. */}
      <div className="shrink-0">
        <FilterBar
          className="shrink-0 border-b px-3 py-0.5"
          relation={view === "graph" ? verticesOf(graph) : relation}
          rowNoun={view === "graph" ? "nodes" : "rows"}
        >
          {/* The rules' tally, after the filters: read in either view, its findings in its popover. */}
          <Boundary fallback={<Skeleton className="h-5 w-24" />}>
            <RulesBadge />
          </Boundary>
        </FilterBar>
      </div>

      <ShellBody className="min-w-0">
        <Resizable
          className="min-h-0"
          onCollapse={() => setDiscover({ panel: "none" })}
          // A collapse is not a width to come back to.
          onResize={(d) => d.size[1] > 0 && setSizes(d.size)}
          panels={[
            { id: "canvas", minSize: 40 },
            { id: "dock", minSize: 18, collapsible: true, collapsedSize: 0 },
          ]}
          size={panelOpen ? sizes : [100, 0]}
        >
          <ResizablePanel className="relative min-w-0 overflow-hidden" id="canvas">
            <ShellMain className="flex size-full min-h-0 flex-col bg-background">
              <div className="relative min-h-0 flex-1">
                {view === "graph" && <GraphRegion id={id} />}
                {/* Hidden, not unmounted, in Graph view: its filters keep filtering the page and stay
                    in the bar as they are drawn in Dashboard, and its charts ask nothing until it is
                    shown again. */}
                <MosaicClients enabled={view === "dashboard"}>
                  <div className="size-full min-h-0" hidden={view !== "dashboard"}>
                    <DashboardView onRelationChange={setRelation} relation={relation} shown={shown} />
                  </div>
                </MosaicClients>
              </div>
              {/* The timeline over the column Settings → Timeline chose, counting `verticesOf(graph)` —
                  every vertex type as one relation — drawn under the canvas as Cosmograph draws it, where a
                  dashboard brushes years with a chart of its own. Hidden, not unmounted, in Dashboard view: its window keeps filtering the
                  page and stays in the bar as a chip to let go of, as the dashboard's filters do in
                  Graph view. A strip of its own, so the brush never covers the legend; with no
                  column chosen there is no strip, and the canvas takes its height. */}
              {timeline && (
                <div className="shrink-0 border-t" hidden={view !== "graph"} style={{ minHeight: 44 }}>
                  <ChartTimeline field={timeline} relation={verticesOf(graph)} title={`Timeline: ${timeline}`} />
                </div>
              )}
            </ShellMain>
          </ResizablePanel>
          <ResizableResizeTrigger hidden={!panelOpen} id="canvas:dock" withHandle />
          <ResizablePanel className="flex min-h-0 min-w-0 flex-col" id="dock">
            {ActiveBody && (
              <ShellAside
                aria-label={`${activeLabel} panel`}
                className="size-full min-h-0 border-s-0 bg-card"
                side="end"
              >
                <div className="flex min-h-9 shrink-0 items-center gap-2 border-b border-border px-3 py-1">
                  <span className="shrink-0 font-medium text-sm">{activeLabel}</span>
                  <Button
                    aria-label="Close panel"
                    className="-me-1 ms-auto"
                    onClick={() => setDiscover({ panel: "none" })}
                    size="icon-sm"
                    variant="ghost"
                  >
                    <XIcon />
                  </Button>
                </div>
                <div className="min-h-0 flex-1">
                  {/* Keyed by panel, so a failed panel does not stay failed under the next one. */}
                  <Boundary className="p-3" fallback={<Skeleton className="m-3 h-40" />} key={panel}>
                    <ActiveBody />
                  </Boundary>
                </div>
              </ShellAside>
            )}
          </ResizablePanel>
        </Resizable>
        <FormatAside shown={view === "dashboard"} />
      </ShellBody>

      <ShellFooter className="h-8 flex-row items-center justify-between px-2">
        <DiscoverFooter />
        {/* Pressing the open panel's icon again collapses the dock. */}
        <ShellDockSwitcher
          aria-label="Panels"
          onValueChange={(next) => setDiscover({ panel: next ?? "none" })}
          value={panelOpen ? panel : null}
        >
          {PANELS.map((p) => (
            <ShellDockItem icon={p.icon} key={p.id} label={p.label} value={p.id} />
          ))}
        </ShellDockSwitcher>
      </ShellFooter>
    </GraphRoot>
    </DashboardStoreProvider>
    </GraphFailure>
  );
}
