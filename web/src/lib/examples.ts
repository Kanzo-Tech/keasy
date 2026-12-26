import type { Schemas } from "@/lib/api/client";

/**
 * The public datasets a workspace can be shown with before it has data of its own: each a connection
 * the dev seed fills (`infra/dev/examples/<name>`), and the graph built from it is one click from
 * Discover. An example whose graph has not been built points at the studio instead.
 */
export interface Example {
  connection: string;
  title: string;
  blurb: string;
  emoji: string;
  /** What the assistant is told the files are, when it starts from the example. */
  prompt?: string;
}

/** Where an example keeps the files a graph is made from, under its connection. */
export const EXAMPLE_DATA = "data/";

/**
 * Where an example keeps its shape document, under its connection: the vocabulary its graph is
 * written in, which names its properties (`yearOpened`, `rideTo`). Started from the example, the
 * assistant is handed it beside the data, as a vocabulary file a person would pick, so it names what
 * it maps as the shapes do rather than as the columns are spelt.
 */
export const EXAMPLE_SHAPES = "shapes/";

/** The first is the one the dashboard leads with. */
export const EXAMPLES: readonly Example[] = [
  { connection: "NYC bike share", title: "New York by bike", blurb: "Stations, the trips between them, and when each opened", emoji: "🚲", prompt: "New York's bike share stations, the trips between them and the year each station opened" },
  { connection: "Nobel laureates", title: "Nobel prizes", blurb: "Laureates, prizes and where they worked", emoji: "🏆", prompt: "Nobel prizes, the people who won them and where they worked" },
  { connection: "Spanish housing", title: "Empty homes in Spain", blurb: "Provinces and municipalities, from the INE", emoji: "🏠", prompt: "Empty homes, rents and tourist flats in Spain's provinces and municipalities" },
  { connection: "OpenFlights", title: "Flights of the world", blurb: "Airports and the routes between them", emoji: "✈️", prompt: "Airports and the direct flights between them" },
  { connection: "LDBC SNB", title: "A social network", blurb: "LDBC's people, forums and posts", emoji: "👥" },
];

/** The connections a graph reads, as its program names them (`@name/path`) or its import's files do. */
export function sourcesOf(graph: Pick<Schemas["Graph"], "script" | "import">): string[] {
  const refs = graph.import?.files ?? [...(graph.script ?? "").replace(/\/\/.*$/gm, "").matchAll(/"@([^"/]+)\//g)].map((m) => `@${m[1]}/`);
  return [...new Set(refs.map((ref) => ref.slice(1).split("/")[0] ?? "").filter(Boolean))];
}

/** The newest completed graph built from `example`'s connection, if any. */
export function builtFrom(example: Example, graphs: readonly Schemas["Graph"][]) {
  return graphs.find((g) => g.status === "completed" && sourcesOf(g).includes(example.connection));
}
