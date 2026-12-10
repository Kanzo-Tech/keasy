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
    descriptor: { key: `${BASE}${file}`, etag: "", columns: columns.map(([name, primitive]) => ({ name, primitive })) },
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
      [["id", "integer"], ["name", "string"], ["gender", "string"], ["born", "time_date", 1]],
      ["id", "name"],
      [
        ["1", "Marie Curie", "female", "1867-11-07"],
        ["2", "Pierre Curie", "male", "1859-05-15"],
        ["3", "Albert Einstein", "male", null],
      ],
    ),
    source(
      "awards.csv",
      [["id", "integer"], ["year", "integer"], ["category", "string"], ["laureate_id", "integer"], ["share", "integer"]],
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
      [["id", "integer"], ["name", "string"], ["city", "string"]],
      ["id"],
      [
        ["100", "Sorbonne", "Paris"],
        ["101", "Kaiser Wilhelm Institute", "Berlin"],
      ],
    ),
    source(
      "affiliations.csv",
      [["laureate_id", "integer"], ["institution_id", "integer"]],
      [],
      [
        ["1", "100"],
        ["2", "100"],
        ["3", "101"],
      ],
    ),
    source("countries.csv", [["code", "string"], ["name", "string"]], ["code", "name"], [["FR", "France"], ["DE", "Germany"]]),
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
 * spells them (`Int` 2, `Float` 3, `Utf8` 5, `Bool` 6, `Date` 8, `Time` 9, `Timestamp` 10); a file
 * holds no language-tagged string.
 */
const ARROW: Record<Exclude<Primitive, "string_lang">, Record<string, unknown>> = {
  string: { typeId: 5 },
  integer: { typeId: 2, bitWidth: 64, isSigned: true },
  float: { typeId: 3, precision: 2 },
  bool: { typeId: 6 },
  time_date: { typeId: 8, unit: 0 },
  time_date_time: { typeId: 10, unit: 2 },
  time_hour: { typeId: 9, unit: 2, bitWidth: 64 },
  time_year: { typeId: 2, bitWidth: 32, isSigned: true },
  uri: { typeId: 5 },
};

/**
 * An engine that answers the statement that types a fixture file — a read of it with no rows — with
 * its columns, as DuckDB-WASM would: all fossil's `describe` asks at `depth: "types"`. Nothing else
 * is answered.
 */
export const DESCRIBING: Engine = {
  async query(sql: string) {
    const described = PROFILE.sources.find((s) => sql.includes(s.descriptor.key));
    if (!/LIMIT 0$/.test(sql) || !described) throw new Error(`The fixture engine answers no ${sql}`);
    const fields = described.descriptor.columns.map((c) => ({ name: c.name, nullable: true, type: ARROW[c.primitive as Exclude<Primitive, "string_lang">] }));
    return { numRows: 0, schema: { fields }, getChild: () => null } as unknown as Awaited<ReturnType<Engine["query"]>>;
  },
  registerFiles: async () => [],
  dropFiles: async () => undefined,
} as unknown as Engine;
