import { Database, House, Network, Settings, type LucideIcon } from "lucide-react";
import { SETTINGS } from "@/lib/settings";
import { lower, WORDS } from "@/lib/vocabulary";

// ── Types ────────────────────────────────────────────────────────────────────

type RouteDef = {
  name: string;
  icon?: LucideIcon;
  /** In the sidebar, for every role. */
  sidebar?: true;
  /** Wants the width: the sidebar is collapsed while it is shown, over the person's preference. */
  immersive?: true;
};

type RouteEntry = RouteDef & { path: string };

/** What a dynamic segment's crumb names, looked up when it renders. */
export type CrumbLabel = { kind: "graph"; id: string };

export type Crumb = RouteEntry & { label?: CrumbLabel };

// ── Data ─────────────────────────────────────────────────────────────────────

/**
 * Single source of truth — every known route in the app.
 * Keyed by path, O(1) lookup, sidebar/breadcrumbs derive from this.
 */
const ROUTES: Record<string, RouteDef> = {
  "/":                            { name: "Dashboard", icon: House, sidebar: true },
  "/graphs":                        { name: WORDS.graphs, icon: Network, sidebar: true },
  "/graphs/new":                    { name: `New ${lower(WORDS.graph)}`, immersive: true },
  "/graphs/new/import":             { name: `Import RDF` },
  "/external-data":               { name: "External data", icon: Database, sidebar: true },
  "/external-data/new":           { name: "New external location" },
  // Settings (not in main sidebar — reached via the user menu); its sections are `lib/settings.ts`'s.
  "/settings":                    { name: "Settings", icon: Settings },
  "/settings/models/new":         { name: "Add your model" },
  "/organization/settings":       { name: "Workspace settings", icon: Settings },
  "/organization/settings/models/new":       { name: "Add model" },
  "/organization/settings/members/invite":   { name: "Invite" },
  "/organization/settings/credentials/new":  { name: "New credential" },
  ...Object.fromEntries(SETTINGS.map((s) => [s.href, { name: s.label }])),
};

/**
 * Routes with a dynamic segment: the name shown until the label resolves, and
 * what to resolve it from. Static routes win, so `/graphs/new` is not a graph.
 * An external location is keyed by its name, so the segment is it.
 */
const DYNAMIC: { pattern: RegExp; name: string | ((id: string) => string); label?: (id: string) => CrumbLabel; immersive?: true }[] = [
  { pattern: /^\/graphs\/([^/]+)$/, name: WORDS.graph, label: (id) => ({ kind: "graph", id }) },
  { pattern: /^\/graphs\/[^/]+\/discover$/, name: WORDS.explore, immersive: true },
  { pattern: /^\/graphs\/[^/]+\/access$/, name: "Access" },
  { pattern: /^\/graphs\/[^/]+\/share$/, name: "Add people" },
  { pattern: /^\/external-data\/([^/]+)$/, name: (name) => name },
  { pattern: /^\/organization\/settings\/models\/[^/]+$/, name: "Edit model" },
  { pattern: /^\/settings\/models\/[^/]+$/, name: "Edit model" },
];

// ── Derived ──────────────────────────────────────────────────────────────────

function findRoute(path: string): Crumb | undefined {
  const def = ROUTES[path];
  if (def) return { ...def, path };
  for (const { pattern, name, label, immersive } of DYNAMIC) {
    const match = pattern.exec(path);
    if (!match) continue;
    const id = match[1] === undefined ? "" : decodeURIComponent(match[1]);
    return { path, name: typeof name === "function" ? name(id) : name, label: label?.(id), immersive };
  }
  return undefined;
}

/**
 * The trail to `path`. `search` is the query it was opened with: the studio opened on a draft
 * (`/graphs/new?draft=…`) edits that graph's recipe, and says so.
 */
export function generateBreadcrumbs(path: string, search?: URLSearchParams): Crumb[] {
  const crumbs: Crumb[] = [{ path: "/", name: "Dashboard" }];
  const draft = path === "/graphs/new" ? search?.get("draft") : null;
  if (draft) {
    return [
      ...crumbs,
      { ...ROUTES["/graphs"], path: "/graphs" },
      { path: `/graphs/${draft}`, name: WORDS.graph, label: { kind: "graph", id: draft } },
      { path: `/graphs/new?draft=${draft}`, name: `Edit ${lower(WORDS.recipe)}` },
    ];
  }

  if (path !== "/") {
    const segments = path.split("/").filter(Boolean);
    let current = "";
    for (let i = 0; i < segments.length; i++) {
      current += `/${segments[i]}`;
      // A path the route table does not know has no crumb: the URL is not a name.
      const crumb = findRoute(current);
      if (crumb) crumbs.push(crumb);
    }
  }

  return crumbs;
}

/** The sidebar is the same for every role: the work is shared, and what a role may change is drawn on the page. */
export function getSidebarRoutes(): RouteEntry[] {
  return Object.entries(ROUTES)
    .filter(([, def]) => def.sidebar)
    .map(([path, def]) => ({ ...def, path }));
}

/**
 * The sidebar's intent at `path`: collapsed where the page wants the width — the editor and its
 * dock, Discover — and the person's own preference everywhere else. Read where the sidebar's
 * provider renders, so the server's HTML is already collapsed and a reload draws no frame of it
 * open.
 */
export function sidebarIntent(path: string): "collapsed" | undefined {
  return findRoute(path)?.immersive ? "collapsed" : undefined;
}
