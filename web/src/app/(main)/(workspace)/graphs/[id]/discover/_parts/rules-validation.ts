"use client";

// eslint-disable-next-line no-restricted-imports -- follows the rules file and the page's subset; a file or a check that fails is shown in the findings' place
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { and, column, count, createTable, type ExprNode, isIn, literal, Query, sql, TableRefNode } from "@uwdata/mosaic-sql";
import { numbers } from "@kanzo-tech/mosaic";
import { engine } from "@kanzo-tech/mosaic/engine";
import { useClauses } from "@kanzo-tech/analytics";
import { useMosaic } from "@kanzo-tech/mosaic/react";
import { usePick } from "@kanzo-tech/graph";
import type { RdfFindingGroup, RdfFindingGroups, RdfPlace, Shapes, ShapeModelJson, TermValue } from "@kanzo-tech/shacl-sql";
import { type FindingSeverity, type FindingTally, tallyFindings } from "@kanzo-tech/ui";
import { queryClient } from "@/lib/api/query-client";
import { GRAPH_KEY, graphKey, rdfQuery, useAttachedGraph, useVertices } from "@/lib/fossil/graph";
import { shacl } from "@/lib/fossil/shacl";
import { ClientError } from "@/lib/errors";

/**
 * A graph's rules, run by shacl-sql on the page's one DuckDB over the graph as RDF — the
 * `"<graph>".triples` view over graphar's `rdf(graph).match()`, every triple of the graph as SQL over
 * its own views, nothing materialised, in the columns shacl-sql reads ({@link triplesFor}). shacl-sql parses
 * the file, validates the triples whose subjects are in the page's subset, and writes the Shape
 * Fragment of what conforms with the focus nodes that conform beside it; keasy only says which subset
 * and reads the answer back. shacl-sql is here for SHACL alone: what the graph means as RDF is graphar's.
 */

/** A term's kind as shacl-sql spells it — `I`, `B`, `L` — and its value: a blank node's label, without `_:`. */
const kindOf = (term: string) => `CASE WHEN starts_with(${term}, '_:') THEN 'B' ELSE 'I' END`;
const valueOf = (term: string) => `CASE WHEN starts_with(${term}, '_:') THEN ${term}[3:] ELSE ${term} END`;

/**
 * graphar's triples (`subject, predicate, object, term_type, datatype, language`, a blank node
 * `_:label`) in the nine columns shacl-sql's SHACL reads: `s_type, s_id, s_value, p, o_type, o_id,
 * o_value, o_datatype, o_lang`, a kind `I`, `B` or `L`, no datatype or language as `''`, and every
 * id 0: the nodes are spelled out, with no dictionary.
 */
export const triplesFor = (sql: string) =>
  `SELECT ${kindOf("subject")} AS s_type, 0 AS s_id, ${valueOf("subject")} AS s_value, predicate AS p, ` +
  `CASE term_type WHEN 'IRI' THEN 'I' WHEN 'BlankNode' THEN 'B' ELSE 'L' END AS o_type, 0 AS o_id, ` +
  `CASE WHEN term_type = 'BlankNode' THEN ${valueOf("object")} ELSE object END AS o_value, ` +
  `coalesce(datatype, '') AS o_datatype, coalesce(language, '') AS o_lang FROM (${sql})`;

/**
 * The base a rules file's relative IRIs resolve against, here and on the server (`RULES_BASE` in
 * `server/src/routes/graphs/rules.rs`): a rules file is text with no address of its own, so `<#S>`
 * needs one to be an IRI at all.
 */
const RULES_BASE = "string://";

/** The rules file as shacl-sql read it: the shapes it runs, and the model a reader names them by. */
export interface ReadRules {
  shapes: Shapes;
  model: ShapeModelJson;
}

/**
 * The rules file parsed — none while there is no file; a file shacl-sql cannot read is the failure, a
 * `ShapesError` placed by line and column.
 */
export function useReadRules(text: string | undefined) {
  const { name: catalog } = useAttachedGraph();
  const read = useQuery({
    queryKey: [...graphKey(catalog), "rules", text],
    queryFn: async (): Promise<ReadRules> => {
      const { Shapes } = await shacl();
      const shapes = Shapes.parse(text!, { base: RULES_BASE });
      return { shapes, model: shapes.model() };
    },
    enabled: text !== undefined,
    staleTime: Infinity,
    retry: false,
  });
  return { rules: read.data, failure: read.error ?? undefined };
}

/** The place the rules' badge picks from: its findings and what conforms are one clause on the page. */
const PICK = "rules";

/** A group as the badge keeps it: shacl-sql's, without its places — only how many vertices they are. */
export interface KeptGroup extends Omit<RdfFindingGroup, "places"> {
  places: RdfPlace[];
  /** How many vertices the group's results are at: the N of its *Show N*. */
  vertices: number;
}

/** A group's identity across two checks of one subset: its rule, its path and its severity. */
export const groupKey = (group: Pick<RdfFindingGroup, "rule" | "severity" | "sample">) =>
  `${group.rule.id}|${group.sample[0]?.place.path ?? ""}|${group.severity}`;

/**
 * One check: shacl-sql's groups without their places, what they were checked over — the subset's
 * vertices of all of them — and what was checked, so the badge can say a later filter or a replaced
 * file left it behind. The places are dropped: 17K focus nodes are not held for a Show that may
 * never be pressed, which finds them again over `subset`.
 */
export interface Checked {
  findings: { conforms: boolean; groups: KeptGroup[]; unchecked: RdfFindingGroups["unchecked"] };
  inScope: number;
  total: number;
  /** The subset's subjects, as SQL — `undefined` for the whole catalog. */
  subset: string | undefined;
  /** The rules file checked, as it was. */
  shapes: string;
  /** Per rule, how many vertices it flags, each once whatever the severity: the N of its *Show N*. */
  flagged: Record<string, number>;
  /**
   * How many of the subset's vertices some rule flags, each once: the scope line's *N conform* is
   * `inScope` less these. A warning is a result too, so a vertex with one does not conform.
   */
  broken: number;
}

/** Why the last check no longer says what the page holds: a filter changed, or the file did. */
export type Stale = "filter" | "rules";

/**
 * The rules, validated **on demand** — TopBraid EDG's and GraphDB's *Validate*: nothing checks by
 * itself, so a timeline that plays or a brush that drags runs no validation beside the page's own
 * queries. `check()` validates what the page holds at that moment — every clause but the rules' own,
 * so showing a finding narrows the graph and never the findings — and a second press, or `stop()`,
 * abandons the first: latest wins. The focus nodes are the subjects of the vertices the subset keeps,
 * each checked against the whole catalog.
 */
export function useRules(rules: ReadRules | undefined, text: string) {
  const graph = useAttachedGraph();
  const { name: catalog } = graph;
  const pick = usePick(PICK);
  // Re-rendered on every clause, only so the badge can say the subset moved since the last check.
  useClauses(useMosaic().selection);
  const vertices = useVertices();
  const predicate = pick.predicate();
  const triples = String(new TableRefNode([catalog, "triples"]));
  const subset = predicate.length
    ? String(Query.from(vertices).select({ s_type: sql`${kindOf("subject")}`, s_id: sql`0`, s_value: sql`${valueOf("subject")}` }).where(predicate))
    : undefined;

  const [state, setState] = useState<{ checked?: Checked; checking: boolean; failure?: unknown }>({ checking: false });
  const running = useRef<AbortController | undefined>(undefined);
  // A check left running when the badge goes is abandoned with it.
  useEffect(() => () => running.current?.abort(), []);

  /**
   * The page's engine, the graph as triples, and the relation shacl-sql reads the focus nodes from: shacl-sql
   * takes a relation's name, so the triples are a view over the graph's tables, and `over`'s subjects
   * a view beside them, each replaced on every read. No subset is no focus, and every target is checked.
   */
  const prepared = async (over: string | undefined, name: string, signal: AbortSignal) => {
    const attachedTo = await engine({ signal });
    const read = await queryClient.fetchQuery(rdfQuery(graph));
    if (!read) throw new ClientError("graph/unreadable", "This graph cannot be read as RDF.", "its graph document names no mapping");
    await attachedTo.query(`CREATE OR REPLACE VIEW ${triples} AS ${triplesFor(read.match().sql)}`, { signal });
    if (over === undefined) return { attachedTo, focus: undefined };
    const focus = new TableRefNode([catalog, name]);
    await attachedTo.query(String(createTable(focus, over, { view: true, replace: true })), { signal });
    return { attachedTo, focus: String(focus) };
  };

  /**
   * shacl-sql's groups over `over`, worded in the reader's languages, preferred first — of every rule,
   * or of `shape` alone: that node shape over every target it declares (shacl-sql's `shape`).
   */
  const validated = async (shapes: Shapes, over: string | undefined, name: string, signal: AbortSignal, shape?: string) => {
    const { attachedTo, focus } = await prepared(over, name, signal);
    const languages = typeof navigator === "undefined" ? [] : [...navigator.languages];
    return { attachedTo, findings: await shapes.validateGroups({ table: triples, focus, engine: attachedTo, signal, languages, shape }) };
  };

  const check = async () => {
    if (!rules) return;
    running.current?.abort();
    const run = new AbortController();
    running.current = run;
    const { signal } = run;
    const over = subset;
    setState((s) => ({ checked: s.checked, checking: true }));
    try {
      const { attachedTo, findings } = await validated(rules.shapes, over, "rules_focus", signal);
      const counted = Query.from(vertices).select({ total: count(), inScope: predicate.length ? count().where(and(...predicate)) : count() });
      const answer = await attachedTo.query(String(counted), { signal });
      const placed = findings.groups.map((group) => ({ ...group, vertices: nodesOf([group]).length }));
      const flagged = Object.fromEntries(rulesOf(rules.model, { ...findings, groups: placed }).map((rule) => [rule.id, nodesOf(rule.groups).length]));
      const groups = placed.map((group) => ({ ...group, places: [] }));
      const checked: Checked = {
        findings: { conforms: findings.conforms, groups, unchecked: findings.unchecked },
        inScope: Number(answer.getChild("inScope")?.get(0)),
        total: Number(answer.getChild("total")?.get(0)),
        subset: over,
        shapes: text,
        flagged,
        broken: nodesOf(findings.groups).length,
      };
      if (running.current === run) setState({ checked, checking: false });
    } catch (failure) {
      if (signal.aborted) return;
      if (running.current === run) setState((s) => ({ checked: s.checked, checking: false, failure }));
    } finally {
      if (running.current === run) running.current = undefined;
    }
  };

  const stop = () => {
    running.current?.abort();
    running.current = undefined;
    setState((s) => ({ checked: s.checked, checking: false }));
  };

  const checked = state.checked;
  const stale: Stale | undefined = !checked ? undefined : checked.shapes !== text ? "rules" : checked.subset !== subset ? "filter" : undefined;

  /** The vertices whose subjects `subjects` selects, published as the rules' clause, named `label`. */
  const publish = async (subjects: ExprNode, label: string) => {
    // Asked for by a press, and nothing stops it once asked: a signal that never aborts.
    const { signal } = new AbortController();
    const ids = numbers(await graph.engine.query(String(Query.from(vertices).select(GRAPH_KEY).where(subjects)), { signal }), GRAPH_KEY);
    pick.pick(ids, label);
  };

  /**
   * The focus nodes of `rule`'s groups that `keep` admits, found again: that rule alone, re-checked
   * over the last check's subset, so they are the N its rows count. Asked for by a press, and
   * nothing stops it.
   */
  const nodesAgain = async (rule: Rule, keep: (group: RdfFindingGroup) => boolean) => {
    if (!rules || !checked) return [];
    const { signal } = new AbortController();
    const { findings } = await validated(rules.shapes, checked.subset, "rules_show_focus", signal, rule.id);
    return nodesOf(findings.groups.filter(keep));
  };

  const showNodes = (nodes: readonly string[], label: string) =>
    publish(
      isIn(
        column("subject"),
        nodes.map((node) => literal(node)),
      ),
      label,
    );

  return {
    checked,
    checking: state.checking,
    failure: state.failure,
    stale,
    check,
    stop,
    picked: pick.picked,
    withdraw: () => pick.pick(null, ""),
    /** Show one sampled node: its vertex becomes the rules' clause. */
    show: showNodes,
    /** Show a group of `rule`'s vertices, found again: they become the rules' clause. */
    showGroup: async (rule: Rule, group: KeptGroup, label: string) => {
      const wanted = groupKey(group);
      await showNodes(await nodesAgain(rule, (g) => groupKey(g) === wanted), label);
    },
    /** Show every vertex `rule` flags, of any severity, found again, each once: the rule's *Show N*. */
    showRule: async (rule: Rule, label: string) => {
      await showNodes(await nodesAgain(rule, () => true), label);
    },
    /** Show every vertex `rule` flags with `severity`, found again, each once. */
    showSeverity: async (rule: Rule, severity: FindingSeverity, label: string) => {
      const wanted = new Set(rule.groups.filter((g) => g.severity === severity).map(groupKey));
      await showNodes(await nodesAgain(rule, (g) => wanted.has(groupKey(g))), label);
    },
    /**
     * Keep what conforms: the focus nodes no rule reports anything for, as shacl-sql names them beside
     * its Shape Fragment, the panel's clause. Not the fragment's subjects: a fragment holds each
     * conforming node's neighbourhood, so a `sh:class` on a route took in every airport it reaches.
     */
    conforming: async (label: string) => {
      const into = String(new TableRefNode([catalog, "rules_fragment"]));
      const conforming = String(new TableRefNode([catalog, "rules_conforming"]));
      // Asked for by a press, and nothing stops it once asked: a signal that never aborts.
      const { signal } = new AbortController();
      const { attachedTo, focus } = await prepared(subset, "rules_focus", signal);
      await rules!.shapes.fragment({ table: triples, focus, engine: attachedTo, into, conforming, signal });
      await publish(sql`${column("subject")} IN (SELECT CASE s_type WHEN 'B' THEN '_:' || s_value ELSE s_value END FROM ${conforming})`, label);
    },
  };
}

/**
 * A rule — a node shape — and the groups of findings filed under it: shacl-sql's groups, each a
 * constraint of the shape at one path and one severity, the worst and largest first.
 */
export interface Rule {
  id: string;
  name: string;
  off: boolean;
  /** Why shacl-sql did not check it, in shacl-sql's words. */
  unchecked?: string;
  groups: KeptGroup[];
  tally: FindingTally;
}

/** The last segment of an IRI: what a reader calls the type or the property. */
const local = (iri: string) => iri.slice(Math.max(iri.lastIndexOf("#"), iri.lastIndexOf("/")) + 1) || iri;

/** A node as `model()` names a shape and the graph spells a subject: its IRI, or `_:` and the label of a blank node. */
const shapeId = (node: TermValue) => (node.termType === "BlankNode" ? `_:${node.value}` : node.value);

/**
 * The groups filed under the rules they came from. A group's `sourceShape` is the node of a node
 * shape or of one of its property shapes, so each finds its rule by that node's id. shacl-sql's order —
 * worst, then largest — holds within a rule.
 */
export function rulesOf(model: ShapeModelJson, checked: Checked["findings"]): Rule[] {
  const owner = new Map<string, Rule>();
  const rules = model.nodeShapes.map((shape) => {
    const rule: Rule = {
      id: shape.id,
      name: shape.targetClasses.map(local).join(", ") || local(shape.id),
      off: Boolean(shape.deactivated),
      groups: [],
      tally: tallyFindings([]),
    };
    owner.set(shape.id, rule);
    for (const property of shape.properties) owner.set(property.id, rule);
    return rule;
  });
  for (const { shape, reason } of checked.unchecked) {
    const rule = owner.get(shapeId(shape));
    if (rule) rule.unchecked = reason;
  }
  for (const group of checked.groups) {
    const rule = group.sourceShape && owner.get(shapeId(group.sourceShape));
    if (rule) rule.groups.push(group);
  }
  for (const rule of rules) rule.tally = tallyFindings(rule.groups);
  return rules;
}

/** Every rule's tally, summed: what the badge reads. */
export const tallyOf = (rules: readonly Rule[]): FindingTally => tallyFindings(rules.flatMap((rule) => rule.groups));

/**
 * The focus nodes of groups, each once, spelled as the graph's `subject` column spells them — a blank
 * node `_:label` — so a node that fails two constraints is one vertex on the page.
 * `severity` keeps the groups of one severity.
 */
export function nodesOf(groups: readonly Pick<RdfFindingGroup, "places" | "severity">[], severity?: FindingSeverity): string[] {
  const kept = severity ? groups.filter((group) => group.severity === severity) : groups;
  return [...new Set(kept.flatMap((group) => group.places.map((place) => shapeId(place.focus))))];
}
