import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { beforeAll, describe, expect, it } from "vitest";
import type { Inferred } from "@fossil-lang/types";
import { infer, initFossilWasm } from "@fossil-lang/wasm";
import { decisionOf, relationsOf } from "./model";
import { NOBEL, PROFILE } from "./nobel.fixture";

/** fossil's model of the small Nobel, the link file read as a link. */
let inferred: Inferred;

beforeAll(async () => {
  const wasm = createRequire(import.meta.url).resolve("@fossil-lang/wasm/pkg/fossil_wasm_bg.wasm");
  await initFossilWasm(readFileSync(wasm));
  inferred = await infer(PROFILE, { choices: { "count/affiliations": "link" } });
});

describe("the decisions, as the chat asks them", () => {
  it("ask which column identifies a thing, and whether a link file's row counts on its own", () => {
    const decisions = inferred.ambiguities.map((a) => decisionOf(a, inferred.model, NOBEL));
    expect(decisions.map((d) => d.id)).toEqual(["key/countries", "count/affiliations"]);
    expect(decisions[0]).toMatchObject({ options: [{ id: "code", label: "code", detail: "e.g. FR" }, { id: "name", label: "name", detail: "e.g. France" }] });
    expect(decisions[1]).toMatchObject({
      question: "Each row of affiliations links laureates to institutions. Is a row only that link, or a thing counted on its own?",
      options: [
        { id: "link", label: "Only a link: laureates → institutions" },
        { id: "thing", label: "A thing of its own: affiliations" },
      ],
    });
  });

  it("each stand at an option fossil recommends, which the chat assumes: a link file only a link", () => {
    expect(inferred.ambiguities.map((a) => [a.id, a.chosen])).toEqual([
      ["key/countries", "code"],
      ["count/affiliations", "link"],
    ]);
  });
});

describe("what the person reads", () => {
  it("is a sentence per thing, with one real row looked up across the files", () => {
    const relations = relationsOf(inferred.model, NOBEL);
    expect(relations.find((r) => r.id === "relation/Awards")).toMatchObject({ example: ["Marie Curie", "1903", "Physics", "4"] });
    expect(relations.find((r) => r.id === "relation/Laureates")?.example?.[0]).toBe("Sorbonne");
  });
});
