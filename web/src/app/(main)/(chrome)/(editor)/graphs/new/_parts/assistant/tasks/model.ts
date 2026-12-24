/**
 * **The model** — docs/design/assistant.md, *`model` — structure from the profile*. The structure is
 * fossil's: `infer` reads the profile and answers a `Schema` in W3C CSVW's words — each table's
 * `primaryKey`, each column's `datatype` and the table it `references` — and each `Decision` it made
 * between candidates, with the features (HoPF's, Jiang and Naumann 2020) each candidate rests on and
 * whether the evidence `settled` it. Nothing is proposed and nothing is asked of a model. What is
 * keasy's is how the person reads it: a decision not settled as a `Decision` of kanzo-ui's in the
 * chat's words, with *why* the first candidate was taken said from its features; a person's answer
 * declared back to `infer` ({@link declaredOf}); and each table as one sentence with one real row.
 */

import type { Candidate, Column, Decision as Inferred, Schema, TableSchema } from "@fossil-lang/types";
import type { Decision } from "@kanzo-tech/ai/task";
import { splitWords } from "@/lib/words";
import type { DecisionItem, Relation } from "../model";
import { type Profiled, rowsOf, type Source, sourceNamed, valuesOf } from "./profile";

const list = new Intl.ListFormat("en-GB", { type: "conjunction" });

/** "a, b and c". */
export const listed = (items: readonly string[]) => list.format(items);

/** A decision's id: what it is about. The person's answers are kept by it. */
export const decisionId = (d: Inferred) => [d.facet, d.table, d.column ?? ""].join("/");

/** A candidate's option id: its value, exactly, so that an answer declares it back. */
const optionId = (c: Candidate) => JSON.stringify(c.value);

/** A source's first value of `column`: what an option's detail shows. */
function exampleOf(source: Source | undefined, column: string): string | undefined {
  const [value] = source ? valuesOf(source, column) : [];
  return value === undefined ? undefined : `e.g. ${value}`;
}

/** A datatype's local name: `gYear` of `http://www.w3.org/2001/XMLSchema#gYear`. */
const local = (datatype: string) => datatype.slice(Math.max(datatype.lastIndexOf("#"), datatype.lastIndexOf("/"), datatype.lastIndexOf(":")) + 1);

/** The datatypes `infer` asks between, as the person says them. */
const DATATYPE_WORDS: Readonly<Record<string, string>> = { gYear: "A year", integer: "A number" };

/** A feature of a candidate, by its name in the paper it comes from. */
const feature = (c: Candidate | undefined, name: string) => c?.features?.find((f) => f.name === name)?.value;

/**
 * Why the first candidate was taken over the second, from the features they differ in: the words
 * each feature of HoPF's means when it is higher (§4.1).
 */
const KEY_WORDS: Readonly<Record<string, string>> = { cardinality: "unique", length: "shorter", position: "further left", suffix: "named like an id" };

function keyWhy(taken: Candidate, other: Candidate | undefined): string {
  const [a, b] = [listed(taken.value.map(splitWords)), other ? listed(other.value.map(splitWords)) : ""];
  if (taken.value.length === 0) return "No column tells one row from another.";
  const columns = feature(taken, "columns");
  if (columns !== undefined) return `It holds ${columns} column${columns === 1 ? "" : "s"} besides the two it links, so a row could be a thing of its own.`;
  const better = Object.keys(KEY_WORDS).filter((k) => (feature(taken, k) ?? 0) > (feature(other, k) ?? 0));
  return better.length === 0 ? `Nothing tells ${a} from ${b} as the better one.` : `${a} is ${listed(better.map((k) => KEY_WORDS[k]!))} than ${b}.`;
}

function referenceWhy(candidates: readonly Candidate[], column: string): string {
  const reference = candidates.find((c) => c.value.length > 0);
  const target = splitWords(reference?.value[0] ?? "");
  const name = feature(reference, "name") ?? 0;
  const spread = feature(reference, "distribution") ?? 0;
  const said = `the name ${splitWords(column)} ${name >= 0.5 ? "points" : "does not point"} to ${target}`;
  const shown = `its values ${spread >= 0.5 ? "spread over theirs as references do" : "bunch up in one corner of theirs"}`;
  const agree = name >= 0.5 === spread >= 0.5;
  return `${said[0]!.toUpperCase()}${said.slice(1)}${agree ? ", and " : ", but "}${shown}.`;
}

/**
 * A decision `infer` did not settle, as the chat asks it: which column tells one row from another,
 * whether a column holds another table's rows or a value, whether a number is a year, and which of
 * two columns keeps a name. Its options are the candidates, best first.
 */
export function decisionOf(d: Inferred, profiled: Profiled): Decision & { why: string } {
  const source = sourceNamed(profiled, d.table);
  const thing = splitWords(d.table);
  const id = decisionId(d);
  const [taken, other] = d.candidates;
  switch (d.facet) {
    case "primaryKey":
      return {
        id,
        question: `Which column tells one of the ${thing} from another?`,
        options: d.candidates.map((c) => ({
          id: optionId(c),
          label: c.value.length === 0 ? "None: a row only links them" : listed(c.value.map(splitWords)),
          detail: c.value.length === 1 ? exampleOf(source, c.value[0]!) : undefined,
        })),
        why: keyWhy(taken!, other),
      };
    case "references":
      return {
        id,
        question: `Is ${splitWords(d.column!)} of the ${thing} one of the ${splitWords(d.candidates.find((c) => c.value.length > 0)?.value[0] ?? "")}, or a value of its own?`,
        options: d.candidates.map((c) => ({
          id: optionId(c),
          label: c.value.length === 0 ? "A value of its own" : `One of the ${splitWords(c.value[0]!)}`,
          detail: exampleOf(source, d.column!),
        })),
        why: referenceWhy(d.candidates, d.column!),
      };
    case "datatype": {
      const [min, max] = [feature(taken, "min"), feature(taken, "max")];
      return {
        id,
        question: `Is ${splitWords(d.column!)} a year, or a number?`,
        options: d.candidates.map((c) => ({ id: optionId(c), label: DATATYPE_WORDS[local(c.value[0]!)] ?? local(c.value[0]!), detail: exampleOf(source, d.column!) })),
        why: `Every value is a whole number from ${min} to ${max}, and the name says year.`,
      };
    }
    case "name":
      return {
        id,
        question: `Several columns of the ${thing} would be called ${splitWords(d.column!)}. Which one is it?`,
        options: d.candidates.map((c) => ({ id: optionId(c), label: splitWords(c.value[0]!), detail: exampleOf(source, c.value[0]!) })),
        why: `${listed(d.candidates.map((c) => splitWords(c.value[0]!)))} make the same name; the first keeps it.`,
      };
  }
}

/**
 * The decisions the person reads: those `infer` did not settle, each assumed at its first candidate,
 * with the person's pick over it. `asked` is `infer`'s answer with nothing declared, which raises
 * every question; `answered`, with the person's answers declared, raises any an answer opened (a key
 * changed is references weighed again) — the declared ones it no longer asks.
 */
export function decisionItems(asked: readonly Inferred[], answered: readonly Inferred[], profiled: Profiled, chosen: Readonly<Record<string, string>>): DecisionItem[] {
  const open = [...asked, ...answered.filter((d) => !asked.some((a) => decisionId(a) === decisionId(d)))].filter((d) => !d.settled);
  return open.map((d) => {
    const { why, ...decision } = decisionOf(d, profiled);
    const about = [d.table, ...(d.column === undefined ? [] : [d.column])].map(splitWords).join(" · ");
    return { decision, about, why, assumed: optionId(d.candidates[0]!), chosen: chosen[decisionId(d)] ?? null };
  });
}

/**
 * The person's answers as `infer` takes them: each a facet declared, in CSVW's words — a table's
 * `primaryKey`, a column's `datatype` or `references` (`null` for a value), and of the columns that
 * make one name, `suppressOutput` on all but the one picked.
 */
export function declaredOf(chosen: Readonly<Record<string, string>>, decisions: readonly Inferred[]): Schema {
  const tables: TableSchema[] = [];
  const table = (source: string) => tables.find((t) => t.source === source) ?? (tables.push({ source, columns: [] }), tables.at(-1)!);
  const column = (t: TableSchema, name: string): Column => t.columns!.find((c) => c.name === name) ?? (t.columns!.push({ name }), t.columns!.at(-1)!);
  for (const d of decisions) {
    const option = chosen[decisionId(d)];
    if (option === undefined) continue;
    const value = JSON.parse(option) as string[];
    const t = table(d.table);
    switch (d.facet) {
      case "primaryKey":
        t.primaryKey = value;
        break;
      case "datatype":
        column(t, d.column!).datatype = value[0];
        break;
      case "references":
        column(t, d.column!).references = value[0] ?? null;
        break;
      case "name":
        for (const c of d.candidates) column(t, c.value[0]!).suppressOutput = c.value[0] !== value[0];
        break;
    }
  }
  return { tables };
}

/**
 * How the schema's tables hang together, one sentence per table with a key and one real row: *awards:
 * year, category, laureate and share — e.g. 1903 · Physics · Marie Curie · 4*. A column that
 * references another table says that table's row, looked up across the files' sample rows by its
 * key; a table no key identifies whose two columns each reference one (a link file) is said in the
 * sentence of the first one's, as the program reads it.
 */
export function relationsOf(schema: Schema, profiled: Profiled): Relation[] {
  const tables = schema.tables ?? [];
  const keyOf = (t: TableSchema) => t.primaryKey ?? [];
  const tableNamed = (name: string) => tables.find((t) => t.source === name);
  /** What the row of `table` whose key is `value` is called: its first text column, else its key. */
  const display = (to: TableSchema, value: string | null | undefined) => {
    const source = sourceNamed(profiled, to.source);
    const [key] = keyOf(to);
    const row = source && key && value != null ? rowsOf(source).find((r) => r[key] === value) : undefined;
    if (!row) return null;
    const named = to.columns?.find((c) => !keyOf(to).includes(c.name) && local(c.datatype ?? "string") === "string" && row[c.name] != null);
    return named ? row[named.name]! : keyOf(to).map((k) => row[k]).join("–");
  };
  const links = tables.filter((t) => keyOf(t).length === 0 && (t.columns ?? []).filter((c) => c.references).length === 2);

  return tables.flatMap((table): Relation[] => {
    const key = keyOf(table);
    const source = sourceNamed(profiled, table.source);
    if (key.length === 0 || !source) return [];
    type Part = { said: string; value: (row: Record<string, string | null>) => string | null };
    const own: Part[] = (table.columns ?? [])
      .filter((c) => c.suppressOutput !== true && (!key.includes(c.name) || (key.length > 1 && c.references)))
      .map((c) => {
        const to = c.references ? tableNamed(c.references) : undefined;
        return to
          ? { said: splitWords(to.source), value: (row) => display(to, row[c.name]) }
          : { said: splitWords(c.name), value: (row) => row[c.name] ?? null };
      });
    // Across a link file: the first link of this row, and its other end.
    const across: Part[] = links.flatMap((link) => {
      const [here, there] = (link.columns ?? []).filter((c) => c.references);
      const to = there?.references ? tableNamed(there.references) : undefined;
      const rows = rowsOf(sourceNamed(profiled, link.source) ?? { ...source, sample: [] });
      if (here?.references !== table.source || !to || key.length !== 1) return [];
      return [{ said: splitWords(to.source), value: (row) => display(to, rows.find((r) => r[here.name] === row[key[0]!])?.[there!.name]) }];
    });
    const parts = [...across, ...own].slice(0, 4);
    if (parts.length === 0) return [];
    const full = rowsOf(source)
      .map((row) => parts.map((p) => p.value(row)))
      .find((values) => values.every((v) => v !== null));
    return [{ id: `relation/${table.source}`, sentence: `${splitWords(table.source)}: ${listed(parts.map((p) => p.said))}`, example: full ? (full as string[]) : null }];
  });
}
