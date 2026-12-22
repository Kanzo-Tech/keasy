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

/** A name's words in a sentence: `Awards` → `awards`, `birthDate` → `birth date`. */
const words = (name: string) => splitWords(name).toLowerCase();

/** A type's variable in a pattern, as `RelationPicker` names it: `Award` → `award`. */
const variable = (type: string) => type.charAt(0).toLowerCase() + type.slice(1);

/** What a row of `type` is called: its first text property that names one. */
const namingOf = (type: VertexType | undefined) => type?.properties.find((p) => NAMING.test(p.name) && p.name !== "subject" && p.type === "VARCHAR")?.name;

/** What a type is broken down by: its first date, else its first text property that names nothing. */
const breakdownOf = (type: VertexType) =>
  type.properties.find(isDate) ?? type.properties.find((p) => p.type === "VARCHAR" && !NAMING.test(p.name));

const isDate = (p: { type: string }) => /^(DATE|TIMESTAMP)/.test(p.type);

/**
 * The questions to start from, written from `graph` as Ask's specs and asked as a person would: for
 * each edge type, a count of its sources by the one they reach (*Which laureate has the most
 * awards?*), and for each vertex type a count by its first date or category-like property (*How are
 * awards split by category?*, *How are laureates spread over birth date?*). A type is named by its
 * file, so it reads as a plural, and an edge or a property by its column, so as a singular; neither
 * is inflected. Each is kept only if Ask's own oracles hold it over `graph`, as the preview will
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
      text: `Which ${words(e.edgeType)} has the most ${words(e.srcType)}?`,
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
      text: isDate(by) ? `How are ${words(t.type)} spread over ${words(by.name)}?` : `How are ${words(t.type)} split by ${words(by.name)}?`,
      spec: { match: [{ as: v, type: t.type }], show: { kind: "chart", type: "bar", x: `${v}.${by.name}`, y: { op: "count" } } },
    });
  }
  const held = await Promise.all(offers.map(async (o) => (await verify(ask, o.spec, { question: o.text, graph, engine })).ok));
  return offers.filter((_, i) => held[i]).slice(0, OFFERED);
}
