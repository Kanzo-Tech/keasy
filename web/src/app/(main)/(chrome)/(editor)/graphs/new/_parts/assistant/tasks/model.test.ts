import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { beforeAll, describe, expect, it } from "vitest";
import type { Inferred } from "@fossil-lang/types";
import { infer, initFossilWasm } from "@fossil-lang/wasm";
import { decisionId, decisionItems, declaredOf, relationsOf } from "./model";
import { NOBEL, PROFILE } from "./nobel.fixture";

/** fossil's schema of the small Nobel, nothing declared. */
let inferred: Inferred;

beforeAll(async () => {
  const wasm = createRequire(import.meta.url).resolve("@fossil-lang/wasm/pkg/fossil_wasm_bg.wasm");
  await initFossilWasm(readFileSync(wasm));
  inferred = await infer(PROFILE);
});

describe("the decisions, as the chat asks them", () => {
  it("are those fossil did not settle: here a year, the keys and references being plain", () => {
    expect(decisionItems(inferred.decisions, inferred.decisions, NOBEL, {}).map((i) => i.decision.id)).toEqual(["datatype/awards/year"]);
  });

  it("ask whether a year is a year, assumed one, with why", () => {
    const [year] = decisionItems(inferred.decisions, inferred.decisions, NOBEL, {});
    expect(year).toMatchObject({
      decision: { question: "Is year a year, or a number?", options: [{ label: "A year", detail: "e.g. 1903" }, { label: "A number" }] },
      assumed: '["http://www.w3.org/2001/XMLSchema#gYear"]',
      chosen: null,
      about: "awards · year",
      why: "Every value is a whole number from 1903 to 1921, and the name says year.",
    });
  });

  it("ask which column tells one row from another, and say what the first is better at", () => {
    const countries = inferred.decisions.find((d) => decisionId(d) === "primaryKey/countries/")!;
    const [item] = decisionItems([{ ...countries, settled: false }], [], NOBEL, {});
    expect(item).toMatchObject({
      decision: {
        question: "Which column tells one of the countries from another?",
        options: [
          { id: '["code"]', label: "code", detail: "e.g. FR" },
          { id: '["name"]', label: "name", detail: "e.g. France" },
        ],
      },
      assumed: '["code"]',
      why: "code is further left than name.",
    });
  });

  it("ask whether a column holds another file's rows, saying whether name and values agree", () => {
    const laureate = inferred.decisions.find((d) => decisionId(d) === "references/awards/laureate_id")!;
    const [item] = decisionItems([{ ...laureate, settled: false }], [], NOBEL, {});
    expect(item).toMatchObject({
      decision: { question: "Is laureate id of the awards one of the laureates, or a value of its own?", options: [{ label: "One of the laureates" }, { label: "A value of its own" }] },
      why: "The name laureate id points to laureates, and its values spread over theirs as references do.",
    });
  });

  it("say which file and column each is about, so two alike in their answer are told apart", () => {
    const [a, b] = ["awards", "affiliations"].map((table) => inferred.decisions.find((d) => d.table === table && d.facet === "references")!);
    const items = decisionItems([{ ...a!, settled: false }, { ...b!, settled: false }], [], NOBEL, {});
    expect(items.map((i) => i.about)).toEqual(["awards · laureate id", "affiliations · laureate id"]);
  });
});

describe("an answer", () => {
  it("is declared to fossil, which takes it as it is, and is still shown at the person's pick", async () => {
    const chosen = { "primaryKey/countries/": '["name"]', "datatype/awards/year": '["http://www.w3.org/2001/XMLSchema#integer"]' };
    const declared = declaredOf(chosen, inferred.decisions);
    expect(declared).toEqual({
      tables: [
        { source: "awards", columns: [{ name: "year", datatype: "http://www.w3.org/2001/XMLSchema#integer" }] },
        { source: "countries", columns: [], primaryKey: ["name"] },
      ],
    });
    const answered = await infer(PROFILE, { declared });
    expect(answered.schema.tables?.find((t) => t.source === "countries")?.primaryKey).toEqual(["name"]);
    expect(answered.schema.tables?.find((t) => t.source === "awards")?.columns?.find((c) => c.name === "year")?.datatype).toBe("http://www.w3.org/2001/XMLSchema#integer");
    // Declared, fossil no longer asks it; the chat still shows it, at the person's answer.
    expect(answered.decisions.some((d) => decisionId(d) === "datatype/awards/year")).toBe(false);
    expect(decisionItems(inferred.decisions, answered.decisions, NOBEL, chosen)).toMatchObject([{ decision: { id: "datatype/awards/year" }, chosen: chosen["datatype/awards/year"] }]);
  });
});

describe("what the person reads", () => {
  it("is a sentence per thing, with one real row looked up across the files", () => {
    const relations = relationsOf(inferred.schema, NOBEL);
    expect(relations.find((r) => r.id === "relation/awards")).toMatchObject({ example: ["1903", "Physics", "Marie Curie", "4"] });
    expect(relations.find((r) => r.id === "relation/laureates")?.example?.[0]).toBe("Sorbonne");
  });
});
