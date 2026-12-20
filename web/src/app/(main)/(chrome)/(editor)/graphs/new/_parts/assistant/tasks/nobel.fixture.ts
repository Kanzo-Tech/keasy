/**
 * A small Nobel, as fossil's profile answers it — laureates, their awards, the institutions they
 * were at and the affiliations linking the two, and a countries file nothing points at. For the
 * steps' tests only.
 */

import type { Engine, Input, Primitive, Profile } from "@fossil-lang/types";
import { profiledOf } from "./profile";

const BASE = "https://data.example/nobel/";

type Col = [name: string, primitive: Primitive, nulls?: number];

function source(file: string, columns: Col[], keys: string[], sample: (string | null)[][]): Profile["sources"][number] {
  return {
    binding: file.replace(/\.csv$/, ""),
    format: "csv",
    descriptor: { key: `${BASE}${file}`, etag: "", columns: columns.map(([name, primitive, nulls = 0]) => ({ name, primitive, optional: nulls > 0 })) },
    columns: columns.map(([name, , nulls = 0]) => ({ name, null_count: nulls, distinct_count: sample.length })),
    candidate_keys: keys,
    rows: sample.length,
    sampled: false,
    sample: sample as string[][],
  };
}

export const PROFILE: Profile = {
  sources: [
    source(
      "laureates.csv",
      [["id", "int"], ["name", "text"], ["gender", "text"], ["born", "date", 1]],
      ["id", "name"],
      [
        ["1", "Marie Curie", "female", "1867-11-07"],
        ["2", "Pierre Curie", "male", "1859-05-15"],
        ["3", "Albert Einstein", "male", null],
      ],
    ),
    source(
      "awards.csv",
      [["id", "int"], ["year", "int"], ["category", "text"], ["laureate_id", "int"], ["share", "int"]],
      ["id"],
      [
        ["10", "1903", "Physics", "1", "4"],
        ["11", "1903", "Physics", "2", "4"],
        ["12", "1911", "Chemistry", "1", "1"],
        ["13", "1921", "Physics", "3", "1"],
      ],
    ),
    source(
      "institutions.csv",
      [["id", "int"], ["name", "text"], ["city", "text"]],
      ["id"],
      [
        ["100", "Sorbonne", "Paris"],
        ["101", "Kaiser Wilhelm Institute", "Berlin"],
      ],
    ),
    source(
      "affiliations.csv",
      [["laureate_id", "int"], ["institution_id", "int"]],
      [],
      [
        ["1", "100"],
        ["2", "100"],
        ["3", "101"],
      ],
    ),
    source("countries.csv", [["code", "text"], ["name", "text"]], ["code", "name"], [["FR", "France"], ["DE", "Germany"]]),
  ],
  inclusions: [
    { from: { source: "awards", column: "laureate_id" }, to: { source: "laureates", column: "id" } },
    { from: { source: "affiliations", column: "laureate_id" }, to: { source: "laureates", column: "id" } },
    { from: { source: "affiliations", column: "institution_id" }, to: { source: "institutions", column: "id" } },
  ],
  failed: [],
};

/** The picked files, as `inputs()` answers their binding lines. */
export const INPUTS: Input[] = ["laureates", "awards", "institutions", "affiliations", "countries"].map((binding) => ({
  binding,
  key: `${BASE}${binding}.csv`,
  location: `${BASE}${binding}.csv`,
  format: "csv",
  role: "data",
}));

export const NOBEL = profiledOf(PROFILE, INPUTS);

/**
 * The Arrow type DuckDB answers a fixture column as — `typeId` and its parameters, as apache-arrow
 * spells them (`Int` 2, `Float` 3, `Utf8` 5, `Bool` 6, `Decimal` 7, `Date` 8, `Time` 9,
 * `Timestamp` 10); a file holds no language-tagged string.
 */
const ARROW: Record<Exclude<Primitive, "lang_text">, Record<string, unknown>> = {
  text: { typeId: 5 },
  int: { typeId: 2, bitWidth: 64, isSigned: true },
  decimal: { typeId: 7, precision: 38, scale: 10, bitWidth: 128 },
  float: { typeId: 3, precision: 2 },
  bool: { typeId: 6 },
  date: { typeId: 8, unit: 0 },
  date_time: { typeId: 10, unit: 2 },
  instant: { typeId: 10, unit: 2, timezone: "UTC" },
  time: { typeId: 9, unit: 2, bitWidth: 64 },
  lang: { typeId: 5 },
  iri: { typeId: 5 },
};

/**
 * An engine that answers the statement that types a fixture file — a read of it with no rows — with
 * its columns, as DuckDB-WASM would: all fossil's `describe` asks at `depth: "types"`. Nothing else
 * is answered.
 */
export const DESCRIBING: Engine = {
  async query(sql: string) {
    const described = PROFILE.sources.find((s) => sql.includes(s.descriptor.key));
    if (described && sql.includes("count(*) > count(")) {
      // Whether each column has an empty cell, in the order asked: what makes a field `Option`.
      const row = described.columns.map((c, i) => [`c${i}`, String(c.null_count > 0)] as const);
      return {
        numRows: 1,
        schema: { fields: row.map(([name]) => ({ name, nullable: true, type: ARROW.text })) },
        getChild: (name: string) => {
          const cell = row.find(([n]) => n === name)?.[1];
          return cell === undefined ? null : { length: 1, get: () => cell, toArray: () => [cell] };
        },
      } as unknown as Awaited<ReturnType<Engine["query"]>>;
    }
    if (!/LIMIT 0$/.test(sql) || !described) throw new Error(`The fixture engine answers no ${sql}`);
    const fields = described.descriptor.columns.map((c) => ({ name: c.name, nullable: true, type: ARROW[c.primitive as Exclude<Primitive, "lang_text">] }));
    return { numRows: 0, schema: { fields }, getChild: () => null } as unknown as Awaited<ReturnType<Engine["query"]>>;
  },
  registerFiles: async () => [],
  dropFiles: async () => undefined,
} as unknown as Engine;
