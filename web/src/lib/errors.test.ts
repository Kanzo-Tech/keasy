import { FossilError, isFossilError } from "@fossil-lang/types";
import { Problem } from "@kanzo-tech/shared";
import { describe, expect, it } from "vitest";
import { coded, descriptionOf, fieldProblem, pageOf, wireOf } from "./errors";

const notFound = () =>
  FossilError.from({
    code: "source/not-found",
    title: "Source not found",
    detail: "nothing at s3://lake/in/users.csv",
    severity: "error",
    data: { location: "s3://lake/in/users.csv" },
  });

describe("a failure, kept as JSON", () => {
  it("is fossil's problem whole when fossil raised it, branched on by code", () => {
    const err = notFound();
    expect(isFossilError(err, "source/not-found")).toBe(true);
    const shown = wireOf(err);
    expect(shown.code).toBe("source/not-found");
    expect(shown.data).toEqual({ location: "s3://lake/in/users.csv" });
    expect(pageOf(shown.code)).toContain("source/not-found");
  });

  it("names the missing file of a source from the location it carries", () => {
    expect(descriptionOf("source/not-found")).toMatchObject({ title: "The source names no file" });
    expect(descriptionOf("source/not-found", { location: "s3://lake/in/users.csv" })?.detail).toContain("s3://lake/in/users.csv");
    expect(descriptionOf("source/not-found")?.detail).not.toContain("undefined");
  });

  it("leaves a fossil code with no entry in fossil's own words", () => {
    expect(descriptionOf("pipeline/cycle")).toBeUndefined();
  });

  it("keeps a coded failure's code through the path every chat failure takes, and codes an uncoded one", () => {
    const refused = new Problem("ai/refused", "The provider refused the call");
    expect(coded(refused, "llm/failed")).toBe(refused);
    expect(coded(new Error("boom"), "llm/failed").code).toBe("llm/failed");
  });

  it("says a graph whose files do not read as GraphAr was built before them, and to build it again", () => {
    expect(descriptionOf("graph/unreadable")).toMatchObject({ title: "This graph's files cannot be read." });
    expect(descriptionOf("graph/unreadable")?.detail).toContain("build it again");
  });

  it("says a model whose key the secrets service holds waits for it, and what still runs", () => {
    expect(descriptionOf("secrets/unavailable")).toMatchObject({ title: "The model's key cannot be reached right now." });
    expect(descriptionOf("secrets/unavailable")?.detail).toContain("needs no key still runs");
  });

  it("is the server's body for a refusal, and has no page", () => {
    const err = new Problem("resource/in-use", "used by sink", { dependents: ["sink"] }, { status: 409, title: "Still in use" });
    expect(wireOf(err)).toEqual({ code: "resource/in-use", title: "Still in use", detail: "used by sink", data: { dependents: ["sink"] } });
    expect(pageOf("resource/in-use")).toBeUndefined();
  });

  it("names anything else by the code it is given", () => {
    expect(wireOf(new Error("boom"), "query/failed")).toMatchObject({ code: "query/failed", detail: "boom" });
  });
});

describe("a failure's cause", () => {
  it("is kept one level down, coded when it can be", () => {
    const store = new Problem("store/silent", "STS", { after: 10_000 }, { status: 504, title: "The store did not answer in time" });
    const shown = wireOf(new Error("could not open the graph", { cause: store }));
    expect(shown).toMatchObject({ code: "web/unknown", cause: { code: "store/silent", data: { after: 10_000 } } });
  });

  it("is a foreign error's own words when it has no code", () => {
    expect(wireOf(new Problem("store/refused", "d", {}, { status: 502, title: "t", cause: new TypeError("Failed to fetch") })).cause).toEqual({
      name: "TypeError",
      detail: "Failed to fetch",
    });
  });
});

describe("a library's coded failure", () => {
  it("is keyed by its code, its data kept", () => {
    const refused = Object.assign(new Error("The model refused"), { code: "ai/refused", data: { status: 401 } });
    expect(coded(refused)).toMatchObject({ code: "ai/refused", data: { status: 401 } });
  });

  it("is read in fossil's grammar, digits and all", () => {
    const code = (c: string) => coded(Object.assign(new Error("x"), { code: c })).code;
    expect(code("source/not-utf8")).toBe("source/not-utf8");
    expect(code("source/-utf8")).toBe("web/unknown");
    expect(code("Source/x")).toBe("web/unknown");
  });

  it("leaves a provider's error event to the fallback, in its own words", () => {
    const event = { message: "The server is overloaded", type: "server_error", code: "overloaded" };
    expect(coded(event, "llm/failed")).toMatchObject({ code: "llm/failed", message: "The server is overloaded" });
  });
});

describe("a host failure fossil wrapped", () => {
  it("keeps keasy's code and data under fossil's", () => {
    const silent = new Problem("store/silent", "STS", { after: 10_000 }, { status: 504, title: "The store did not answer in time" });
    const wrapped = FossilError.of("storage/host-refused", { scope: "graph x" }, { cause: silent });
    expect(wireOf(wrapped)).toMatchObject({
      code: "storage/host-refused",
      cause: { name: "Problem", code: "store/silent", data: { after: 10_000 } },
    });
  });

  it("keeps keasy's code in a stored problem, a level further down", () => {
    const missing = new Problem("graph/not-found", "No such graph", {}, { status: 404, title: "Graph not found" });
    const refused = FossilError.of("storage/host-refused", { scope: "graph x" }, { cause: missing });
    const unread = FossilError.of("document/not-registered", { document: "people.shex" }, { cause: refused.problem });
    const stored = JSON.parse(JSON.stringify(unread.problem)) as typeof unread.problem;
    expect(wireOf(FossilError.from(stored))).toMatchObject({
      code: "document/not-registered",
      cause: { code: "storage/host-refused", cause: { code: "graph/not-found" } },
    });
  });
});

describe("a refusal about one field", () => {
  it("names the field and says it in the server's words", () => {
    const taken = new Problem("graph/folder-taken", "people is held", { field: "folder" }, { status: 409, title: "Folder taken" });
    expect(fieldProblem(taken)).toEqual({ field: "folder", message: "people is held" });
  });

  it("falls back to the server's detail for a code keasy has no words for", () => {
    const misspelled = new Problem("request/invalid", "a name cannot hold '/'", { field: "name" }, { status: 400, title: "Invalid" });
    expect(fieldProblem(misspelled)).toEqual({ field: "name", message: "a name cannot hold '/'" });
  });

  it("is null for a refusal about no field, or a failure that is not the server's", () => {
    expect(fieldProblem(new Problem("server/internal", "d", {}, { status: 500, title: "t" }))).toBeNull();
    expect(fieldProblem(new Problem("request/invalid", "d", { field: null }, { status: 400, title: "t" }))).toBeNull();
    expect(fieldProblem(new Error("boom"))).toBeNull();
  });
});
