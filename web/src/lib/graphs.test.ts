import { describe, expect, it } from "vitest";
import type { Schemas } from "@/lib/api/client";
import { folderHolder, primaryAction, type Viewer } from "./graphs";

const graph = (over: Partial<Schemas["Graph"]>): Schemas["Graph"] =>
  ({
    id: "j",
    status: "idle",
    created_at: "",
    created_by: { id: "u-1", name: "Ana" },
    owner: { id: "u-1", name: "Ana" },
    sink_connection: "sink",
    can: { use: true, operate: true, manage: true },
    access: "writer",
    can_stop: false,
    cancel_requested: false,
    ...over,
  }) as Schemas["Graph"];

const member: Viewer = { member: true, me: "u-1", runsHere: false };
const guest: Viewer = { member: false, me: "u-3", runsHere: false };

describe("the header's primary action", () => {
  it("is the state's next step for whoever may take it", () => {
    expect(primaryAction(graph({ status: "draft" }), member)).toMatchObject({ kind: "edit" });
    expect(primaryAction(graph({ status: "idle" }), member)).toMatchObject({ kind: "run" });
    expect(primaryAction(graph({ status: "failed" }), member)).toMatchObject({ kind: "run-again" });
    expect(primaryAction(graph({ status: "cancelled" }), member)).toMatchObject({ kind: "run-again" });
    expect(primaryAction(graph({ status: "completed" }), member)).toMatchObject({ kind: "explore" });
    for (const status of ["draft", "idle", "failed", "completed"] as const) {
      expect(primaryAction(graph({ status }), member).blocked).toBeUndefined();
    }
  });

  it("shows a guest Explore, disabled until there is output", () => {
    expect(primaryAction(graph({ status: "completed" }), guest)).toMatchObject({ kind: "explore" });
    for (const status of ["draft", "idle", "running", "failed"] as const) {
      expect(primaryAction(graph({ status, can: { use: true, operate: false, manage: false } }), guest)).toMatchObject({
        kind: "explore",
        blocked: "No output yet",
      });
    }
  });

  it("runs another member's graph only once it is shared with them as Writer, and says why not before", () => {
    const theirs = { can: { use: true, operate: false, manage: false }, access: "reader" as const };
    expect(primaryAction(graph({ status: "idle", ...theirs }), member).blocked).toMatch(/shared with as Writer/);
    expect(primaryAction(graph({ status: "draft", ...theirs }), member).blocked).toMatch(/owner \(Ana\), a workspace owner/);
    const shared = { can: { use: true, operate: true, manage: true }, access: "writer" as const };
    expect(primaryAction(graph({ status: "idle", ...shared }), member)).toEqual({ kind: "run", label: "Run" });
    expect(primaryAction(graph({ status: "failed", ...shared }), member).blocked).toBeUndefined();
  });

  it("stops a run here at once, elsewhere if allowed, and recovers one this tab lost", () => {
    const running = graph({ status: "running", runner: { id: "u-1", name: "u-1" }, can_stop: true });
    expect(primaryAction(running, { ...member, runsHere: true })).toMatchObject({ kind: "stop" });
    expect(primaryAction(running, member)).toMatchObject({ kind: "recover" });
    const theirs = graph({ status: "running", runner: { id: "u-2", name: "u-2" }, can_stop: false });
    expect(primaryAction(theirs, member)).toMatchObject({ kind: "stop", blocked: expect.stringMatching(/owner/) });
    const asAdmin = graph({ status: "running", runner: { id: "u-2", name: "u-2" }, can_stop: true, cancel_requested: true });
    expect(primaryAction(asAdmin, member)).toMatchObject({ kind: "stop", blocked: "Stopping…" });
  });
});

describe("the graph that already writes to a folder", () => {
  const held = graph({ id: "g1", status: "completed", sink_connection: "lake", folder: "nobel" });
  const draft = graph({ id: "g2", status: "draft", sink_connection: "lake", folder: "nobel" });

  it("is a graph past draft in the same sink and folder, never the graph itself", () => {
    expect(folderHolder([draft, held], "lake", "nobel")?.id).toBe("g1");
    expect(folderHolder([held], "lake", "nobel", "g1")).toBeUndefined();
  });

  it("is none for a draft, another sink or another folder", () => {
    expect(folderHolder([draft], "lake", "nobel")).toBeUndefined();
    expect(folderHolder([held], "other", "nobel")).toBeUndefined();
    expect(folderHolder([held], "lake", "nobel-2")).toBeUndefined();
  });
});
