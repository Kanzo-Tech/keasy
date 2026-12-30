import { Bike, type LucideIcon } from "lucide-react";
import type { Schemas } from "@/lib/api/client";

/**
 * The public datasets a workspace can be shown with before it has data of its own: each a folder of
 * the one connection the dev seed fills, **Demos** (`infra/dev/demos/<folder>`), and the graph
 * built from it is one click from Discover. An example whose graph has not been built points at the
 * studio instead.
 */
export interface Example {
  connection: string;
  /** The example's folder in its connection, with its slash: `bikeshare/`. */
  folder: string;
  title: string;
  blurb: string;
  /** lucide's, as every other icon in the app is: an emoji drew in its own colours and its own weight beside them. */
  icon: LucideIcon;
  /** What the assistant is told the files are, when it starts from the example. */
  prompt?: string;
}

/** Where an example keeps the files a graph is made from, under its folder. */
export const EXAMPLE_DATA = "data/";

/**
 * Where an example keeps its shape document, under its folder: the vocabulary its graph is
 * written in, which names its properties (`yearOpened`, `rideTo`). Started from the example, the
 * assistant is handed it beside the data, as a vocabulary file a person would pick, so it names what
 * it maps as the shapes do rather than as the columns are spelt.
 */
export const EXAMPLE_SHAPES = "shapes/";

/**
 * The one example: New York's bike share. Ángel kept it alone on 2026-12-29; the other datasets stay
 * the dev seed's (`infra/dev/examples/`), which only the smoke suite reads, through a connection of
 * its own, and are offered nowhere. *What would reverse it:* a second example a person is shown something new by.
 */
export const EXAMPLES: readonly Example[] = [
  { connection: "Demos", folder: "bikeshare/", title: "New York by bike", blurb: "Stations, the trips between them, and when each opened", icon: Bike, prompt: "New York's bike share stations, the trips between them and the year each station opened" },
];

/** The connections a graph reads, as its program names them (`@name/path`) or its import's files do. */
export function sourcesOf(graph: Pick<Schemas["Graph"], "script" | "import">): string[] {
  const refs = graph.import?.files ?? [...(graph.script ?? "").replace(/\/\/.*$/gm, "").matchAll(/"@([^"/]+)\//g)].map((m) => `@${m[1]}/`);
  return [...new Set(refs.map((ref) => ref.slice(1).split("/")[0] ?? "").filter(Boolean))];
}

/** Where `example`'s files are, as a program names them: `@Demos/bikeshare/`. */
export function exampleRoot(example: Example): string {
  return `@${example.connection}/${example.folder}`;
}

/**
 * The newest completed graph built from `example`'s folder, if any: its program names a file under
 * it. By the folder and not the connection, which every example shares.
 */
export function builtFrom(example: Example, graphs: readonly Schemas["Graph"][]) {
  const root = `"${exampleRoot(example)}`;
  return graphs.find((g) => g.status === "completed" && ((g.script ?? "").includes(root) || (g.import?.files ?? []).some((f) => f.startsWith(root.slice(1)))));
}
