import { describe, expect, it } from "vitest";
import { generateBreadcrumbs, getSidebarRoutes } from "./route-config";

describe("generateBreadcrumbs", () => {
  it("names a graph's crumb from the graph, not from its id", () => {
    const crumbs = generateBreadcrumbs("/graphs/0b5d6c1e-1111-4222-8333-444455556666/discover");
    expect(crumbs.map((c) => c.name)).toEqual(["Dashboard", "Graphs", "Graph", "Explore"]);
    expect(crumbs[2].label).toEqual({ kind: "graph", id: "0b5d6c1e-1111-4222-8333-444455556666" });
  });

  it("names an external location by its name, as it is written", () => {
    expect(generateBreadcrumbs("/external-data/LDBC%20SNB").at(-1)).toMatchObject({ name: "LDBC SNB", path: "/external-data/LDBC%20SNB" });
  });

  it("lets a static route win over a dynamic one", () => {
    const crumbs = generateBreadcrumbs("/graphs/new");
    expect(crumbs.at(-1)).toMatchObject({ name: "New graph", path: "/graphs/new" });
    expect(crumbs.at(-1)?.label).toBeUndefined();
  });

  it("says the studio opened on a draft edits that graph's recipe", () => {
    const crumbs = generateBreadcrumbs("/graphs/new", new URLSearchParams("draft=abc"));
    expect(crumbs.map((c) => c.name)).toEqual(["Dashboard", "Graphs", "Graph", "Edit recipe"]);
    expect(crumbs[2]).toMatchObject({ path: "/graphs/abc", label: { kind: "graph", id: "abc" } });
  });
});

describe("getSidebarRoutes", () => {
  it("draws the same sidebar for every role", () => {
    expect(getSidebarRoutes().map((r) => r.path)).toEqual(["/", "/graphs", "/external-data"]);
  });

  it("names every settings section, under the context it is in", () => {
    expect(generateBreadcrumbs("/organization/settings/members").map((c) => c.name)).toEqual(["Dashboard", "Workspace settings", "Members"]);
    expect(generateBreadcrumbs("/settings/models").map((c) => c.name)).toEqual(["Dashboard", "Settings", "Models"]);
  });

  it("names a graph's Access page and its share screen", () => {
    expect(generateBreadcrumbs("/graphs/g1/access").at(-1)?.name).toBe("Access");
    expect(generateBreadcrumbs("/graphs/g1/share").at(-1)?.name).toBe("Add people");
  });

  it("names a stored model by what the screen does to it", () => {
    expect(generateBreadcrumbs("/organization/settings/models/abc").at(-1)?.name).toBe("Edit model");
    expect(generateBreadcrumbs("/organization/settings/models/new").at(-1)?.name).toBe("Add model");
  });
});
