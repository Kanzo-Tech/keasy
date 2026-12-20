/**
 * **The model** — docs/design/assistant.md, *`model` — structure from the profile*. The structure is
 * fossil's: `infer` reads the profile and answers the model it implies — a type per file with a key,
 * a field per column, an edge per inclusion that lands on a key, a link file between two types an
 * edge across it — and the ambiguities it took a default for. Nothing is proposed and nothing is
 * asked of a model. What is keasy's is how the person reads it: each ambiguity as a `Decision` in
 * the chat's words, with the default it can be assumed at, and each type as one sentence with one
 * real row.
 */

import type { Ambiguity, Model, ModelType } from "@fossil-lang/types";
import type { Decision } from "@kanzo-tech/ai/task";
import { splitWords } from "@/lib/words";
import type { Relation } from "../model";
import { type Profiled, rowsOf, type Source, sourceNamed, valuesOf } from "./profile";

/** A source's first value of `column`: what an option's detail shows. */
function exampleOf(source: Source | undefined, column: string): string | undefined {
  const [value] = source ? valuesOf(source, column) : [];
  return value === undefined ? undefined : `e.g. ${value}`;
}

/** A column as an option: its words, and one of its values. */
const columnOptions = (source: Source | undefined, columns: readonly string[]) =>
  columns.map((c) => ({ id: c, label: splitWords(c), detail: exampleOf(source, c) }));

/**
 * An ambiguity of `infer`'s as the chat asks it: which column identifies one of a type, whether a
 * link file's row is only a link or a thing of its own, and which of two columns a name keeps.
 */
export function decisionOf(ambiguity: Ambiguity, model: Model, profiled: Profiled): Decision {
  const { about, id, options } = ambiguity;
  switch (about.kind) {
    case "key": {
      const type = model.types.find((t) => t.source === about.source)?.name ?? about.source;
      return {
        id,
        question: `Which column tells one ${splitWords(type)} from another?`,
        options: columnOptions(sourceNamed(profiled, about.source), options),
      };
    }
    case "count": {
      const [from, to, link] = [splitWords(about.from), splitWords(about.to), about.source];
      return {
        id,
        question: `Each row of ${link} links ${from} to ${to}. Is a row only that link, or a thing counted on its own?`,
        options: options.map((o) =>
          o === "link"
            ? { id: o, label: `Only a link: ${from} → ${to}`, detail: `${link} only links them` }
            : { id: o, label: `A thing of its own: ${splitWords(link)}`, detail: "counted on its own" },
        ),
      };
    }
    case "name": {
      const source = sourceNamed(profiled, model.types.find((t) => t.name === about.type)?.source ?? "");
      return {
        id,
        question: `Several columns of ${splitWords(about.type)} would be called ${splitWords(about.name)}. Which one is it?`,
        options: columnOptions(source, options),
      };
    }
  }
}

/**
 * The option an ambiguity is assumed at without asking, when it has a safe default: any candidate
 * key identifies a row, and any of the columns can keep a name. How a link file is counted is the
 * person's, so it has none, and the build waits on it.
 */
export const assumedOf = (ambiguity: Ambiguity): string | null => (ambiguity.about.kind === "count" ? null : ambiguity.chosen);

const list = new Intl.ListFormat("en-GB", { type: "conjunction" });

/** "a, b and c". */
export const listed = (items: readonly string[]) => list.format(items);

/**
 * How the model's types hang together, one sentence per type with one real row: *each award has a
 * laureate, a year and a category — e.g. Marie Curie · 1903 · Physics*. An edge's value is its other
 * end, looked up across the files' sample rows through the column it lands on.
 */
export function relationsOf(model: Model, profiled: Profiled): Relation[] {
  const typeNamed = (name: string) => model.types.find((t) => t.name === name);
  /** The row of `type` whose identity is `value`, from its file's sample. */
  const find = (type: ModelType, value: string | null) => {
    const source = sourceNamed(profiled, type.source);
    if (!source || value === null) return undefined;
    return rowsOf(source).find((r) => r[type.identity[0]!.column] === value);
  };
  /** What a row of `type` is called: its first text field, else its identity. */
  const display = (type: ModelType, row: Record<string, string | null>) => {
    const named = type.fields.find((f) => f.primitive === "text" && row[f.column] != null);
    return named ? row[named.column]! : type.identity.map((c) => row[c.column]).join("–");
  };

  return model.types.flatMap((type): Relation[] => {
    const source = sourceNamed(profiled, type.source);
    if (!source) return [];
    const out = model.edges.filter((e) => e.from === type.name);
    const fields = type.fields.filter((f) => !type.identity.some((i) => i.column === f.column) && !out.some((e) => e.column === f.column));
    const parts = [...out.map((e) => ({ edge: e })), ...fields.map((f) => ({ field: f }))].slice(0, 4);
    if (parts.length === 0) return [];
    const said = parts.map((p) => splitWords("edge" in p ? p.edge.name : p.field.name));

    const valueOf = (row: Record<string, string | null>, part: (typeof parts)[number]): string | null => {
      if ("field" in part) return row[part.field.column] ?? null;
      const { edge } = part;
      const to = typeNamed(edge.to);
      if (!to) return null;
      let value: string | null | undefined = row[edge.column];
      if (edge.join !== undefined) {
        // Across a link file: the first link of this row, and its other end.
        const link = sourceNamed(profiled, edge.on);
        const ofThis = (link ? rowsOf(link) : []).find((r) => r[edge.join!] === row[type.identity[0]!.column]);
        value = ofThis?.[edge.column];
      }
      const end = find(to, value ?? null);
      return end ? display(to, end) : null;
    };
    const rows = rowsOf(source);
    const full = rows.map((row) => parts.map((p) => valueOf(row, p))).find((values) => values.every((v) => v !== null));
    return [
      {
        id: `relation/${type.name}`,
        sentence: `${splitWords(type.name)}: ${listed(said)}`,
        example: full ? (full as string[]) : null,
      },
    ];
  });
}
