"use client";

import { useCallback } from "react";
import { connectionsQuery, http, invalidate, type Schemas } from "@/lib/api/client";
import { queryClient } from "@/lib/api/query-client";
import { startBuild, useProgramBuild, type BuildProgress, type BuildSteps } from "@/lib/fossil/build";
import { startRun } from "@/app/(main)/(chrome)/graphs/[id]/_parts/use-browser-graph-runner";
import type { Program } from "@/lib/fossil/program";
import { compileChecked } from "@/lib/fossil/check";
import { host } from "@/lib/fossil/host";
import { open } from "@fossil-lang/wasm";
import { engine } from "@kanzo-tech/mosaic/engine";
import { freshFolder } from "./folder";

/** Where the graph lands and what it is called, when the caller knows; otherwise chosen here. */
export interface BuildOutput {
  /** The sink connection's name; the workspace's first sink when absent. */
  sink?: string;
  /** The graph's name. */
  name?: string;
  /** The output's folder under the sink; a fresh one for the name when absent. */
  folder?: string;
  /**
   * The draft the editor keeps, saved now with everything typed into it: its id. The graph is that
   * draft, submitted, rather than one made here.
   */
  draft?: () => Promise<string>;
}

const UNNAMED = "New graph";

/**
 * Build creates nothing from a program that does not compile: checked as the run checks it
 * (`compileChecked`), on a program of its own, before the graph exists. Without it a program the
 * editor's check had not finished reading became a graph whose run failed on the same errors.
 */
async function compiles({ script, documents }: Program): Promise<void> {
  const opened = await open("build.fossil", { host, text: script, documents });
  try {
    await compileChecked(opened, { engine: await engine({}) });
  } finally {
    opened.close();
  }
}

/** The sink the graph lands in: the one named, else the workspace's first. */
async function sinkOf(named: string | undefined): Promise<string> {
  if (named) return named;
  const connections = await queryClient.fetchQuery(connectionsQuery);
  const sink = connections.find((c) => c.target.direction === "sink");
  if (!sink) throw new Error("There is no sink connection to build the graph into. Add one under Connections.");
  return sink.name;
}

/**
 * keasy's steps of a build (`lib/fossil/build.ts`): the graph is a draft — the editor's own, or one
 * made here — submitted, then run with this tab as its
 * runner, in the run's worker, under the graph's lease (`startRun`), its graph written under its job.
 */
export function keasySteps(output: BuildOutput = {}): BuildSteps<Schemas["Graph"]> {
  return {
    async create({ script, documents }) {
      await compiles({ script, documents });
      const name = output.name?.trim() || UNNAMED;
      const folder = output.folder ?? freshFolder(name);
      const id = output.draft ? await output.draft() : await made({ script, documents }, name, folder, output);
      await http.POST("/v1/graphs/{id}/submit", { params: { path: { id } }, body: { name, folder } });
      const { data: running } = await http.POST("/v1/graphs/{id}/run", { params: { path: { id } } });
      await invalidate("/v1/graphs");
      return running!;
    },
    async full(graph) {
      const ended = await startRun(graph);
      if (ended.status === "failed") throw ended.problem;
      if (ended.status === "cancelled") throw new DOMException("The build was stopped", "AbortError");
    },
  };
}

/** A draft of `program` made in the sink. */
async function made({ script, documents }: Program, name: string, folder: string, output: BuildOutput): Promise<string> {
  const sink_connection = await sinkOf(output.sink);
  const { data: draft } = await http.POST("/v1/graphs", {
    body: { script, documents, name, folder, sink_connection },
  });
  return draft!.id;
}

/**
 * The whole graph `program` builds, on request: `progress` is `null` until `build(output)` is called
 * — *Build graph*, in the header or on the Assistant's plan — then the build's. What the graph is
 * called and where it lands are the caller's when it asks. One build per program, which outlives the
 * page, so the person can go to Discover while it runs.
 */
export function useBuild(program: Program | null): { progress: BuildProgress | null; build: (output: BuildOutput) => void } {
  const build = useCallback(
    (output: BuildOutput) => {
      if (program !== null) startBuild(program, keasySteps(output));
    },
    [program],
  );
  return { progress: useProgramBuild(program), build };
}
