/**
 * **The requirements** — docs/design/assistant.md, *The three steps, and the one Task*. The questions
 * a person could ask of the preview's graph, offered as chips: Ask's specs written from the graph,
 * not by a model — a count by the thing an edge reaches, a count by a field — each kept only if Ask's
 * oracles hold it over that graph, and asked as that spec. A question the person types is the
 * preview's Ask's: that is the one place a model reads it.
 */

import type { VertexType } from "@kanzo-tech/graphar";
import { ask, type AskInput, type AskSpec } from "@kanzo-tech/ai/data";
import { verify } from "@kanzo-tech/ai/task";
import { splitWords } from "@/lib/words";

/** A question on offer: its words, and Ask's spec, which the preview asks with no model. */
export interface Requirement {
  text: string;
  spec: AskSpec;
}

/** The most chips on offer. */
const OFFERED = 4;

/** Properties a breakdown by is no answer: one value per thing. */
const NAMING = /^(subject|name|title|label|description|url|email|id)$/i;

/** How many bars the thing an edge reaches most keeps. */
const TOP = 10;

/** A type's words opening a sentence: `Award`, `Flight route`. */
const opening = (type: string) => splitWords(type).replace(/^./, (c) => c.toUpperCase());

/** A type's variable in a pattern, as `RelationPicker` names it: `Award` → `award`. */
const variable = (type: string) => type.charAt(0).toLowerCase() + type.slice(1);

/** What a row of `type` is called: its first text property that names one. */
const namingOf = (type: VertexType | undefined) => type?.properties.find((p) => NAMING.test(p.name) && p.name !== "subject" && p.type === "VARCHAR")?.name;

/** What a type is broken down by: its first date, else its first text property that names nothing. */
const breakdownOf = (type: VertexType) =>
  type.properties.find((p) => /^(DATE|TIMESTAMP)/.test(p.type)) ?? type.properties.find((p) => p.type === "VARCHAR" && !NAMING.test(p.name));

/**
 * The questions to start from, written from `graph` as Ask's specs: for each edge type, a count of
 * its sources by the one they reach (*Award count by laureate*), and for each vertex type a count by
 * its first date or category-like property (*Award count by category*). A name is said as given,
 * never inflected. Each is kept only if Ask's own oracles hold it over `graph`, as the preview will
 * ask it: its answer is known before it is asked, and no model reads it.
 */
export async function offersOf({ graph, engine }: Pick<AskInput, "graph" | "engine">): Promise<Requirement[]> {
  const typeNamed = (name: string) => graph.vertexTypes.find((t) => t.type === name);
  const offers: Requirement[] = [];
  for (const e of graph.edgeTypes) {
    const named = namingOf(typeNamed(e.dstType));
    if (!named || e.srcType === e.dstType) continue;
    const [from, to] = [variable(e.srcType), variable(e.dstType)];
    offers.push({
      text: `${opening(e.srcType)} count by ${splitWords(e.edgeType).toLowerCase()}`,
      spec: {
        match: [{ as: from, type: e.srcType }, { edge: e.edgeType }, { as: to, type: e.dstType }],
        show: { kind: "chart", type: "bar", x: `${to}.${named}`, y: { op: "count" } },
        top: TOP,
      },
    });
  }
  for (const t of graph.vertexTypes) {
    const by = breakdownOf(t);
    if (!by) continue;
    const v = variable(t.type);
    offers.push({
      text: `${opening(t.type)} count by ${splitWords(by.name).toLowerCase()}`,
      spec: { match: [{ as: v, type: t.type }], show: { kind: "chart", type: "bar", x: `${v}.${by.name}`, y: { op: "count" } } },
    });
  }
  const held = await Promise.all(offers.map(async (o) => (await verify(ask, o.spec, { question: o.text, graph, engine })).ok));
  return offers.filter((_, i) => held[i]).slice(0, OFFERED);
}
