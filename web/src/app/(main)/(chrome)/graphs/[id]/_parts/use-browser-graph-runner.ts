import { useSyncExternalStore } from "react";
import { engine } from "@kanzo-tech/mosaic/engine";
import { http, invalidate, retryable, type Schemas } from "@/lib/api/client";
import { bounds } from "@/lib/api/spec";
import { host } from "@/lib/fossil/host";
import { runInto } from "@/lib/fossil/run";
import { importInto } from "@/lib/rdf/run";
import { toastError, wireOf } from "@/lib/errors";

/**
 * How long the server waits on a running graph before it sweeps it, as the server publishes it, and
 * how often the graph says it is still being run: four times within it, so one lost beat is not an
 * abandoned run.
 */
export const LEASE_MS = bounds.graph_lease_ms;
export const HEARTBEAT_MS = LEASE_MS / 4;

export interface Lease {
  /** Start renewing the lease every {@link HEARTBEAT_MS}. */
  hold(): void;
  release(): void;
  /**
   * The run's end: the heartbeat stops and its beat still out lands first, so the end is the last
   * thing the server hears — a beat taken after it is refused `graph/ended`. Then `send`, asked again
   * on a transient failure until the lease would have expired; past that the server's sweep owns the
   * graph, and the last failure is thrown.
   */
  report<T>(send: () => Promise<T>): Promise<T>;
}

/**
 * What the runner reports of graph `id`: that it still runs (renewing the lease), or how it ended. The
 * answer says whether someone asked the run to stop.
 */
export async function reportStatus(
  id: string,
  body: Schemas["GraphStatusReport"],
): Promise<Schemas["RunSignal"] | undefined> {
  const { data } = await http.POST("/v1/graphs/{id}/status", { params: { path: { id } }, body });
  return data;
}

export function lease(
  id: string,
  {
    // `running`, sent again, is the heartbeat: it renews the lease.
    beat = () => reportStatus(id, { status: "running" }),
    // Someone asked the run to stop, from this page or another: the run aborts and reports it.
    onStopAsked = () => {},
    now = Date.now,
    wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  }: {
    beat?: () => Promise<Schemas["RunSignal"] | undefined>;
    onStopAsked?: () => void;
    now?: () => number;
    wait?: (ms: number) => Promise<void>;
  } = {},
): Lease {
  let renewed = now();
  let timer: ReturnType<typeof setInterval> | undefined;
  // The beat still out, if any. One writer: a beat is not sent while another is out, and the end
  // waits for it, as the server takes requests in any order.
  let beating: Promise<void> | undefined;
  return {
    hold() {
      renewed = now();
      timer = setInterval(() => {
        if (beating) return;
        beating = beat()
          .then(
            (signal) => {
              renewed = now();
              if (signal?.cancel_requested) onStopAsked();
            },
            (err: unknown) => {
              // The graph ended without us (the sweep, or another tab): nothing left to hold.
              if (!retryable(err)) clearInterval(timer);
            },
          )
          .finally(() => {
            beating = undefined;
          });
      }, HEARTBEAT_MS);
    },
    release() {
      clearInterval(timer);
    },
    async report(send) {
      clearInterval(timer);
      // Settles either way: the beat's own handlers have had its answer.
      await beating;
      for (let delay = 1_000; ; delay = Math.min(delay * 2, 8_000)) {
        try {
          return await send();
        } catch (err) {
          if (!retryable(err) || now() + delay - renewed >= LEASE_MS) throw err;
          await wait(delay);
        }
      }
    },
  };
}

/** How a run this tab ran ended, as it reported it. */
export type RunOutcome = { status: "completed" } | { status: "failed"; problem: unknown } | { status: "cancelled" };

/** A run this tab is running: what the page re-attaches to when it is opened again. */
export interface LiveRun {
  /** End it here, now, and report it `cancelled`. */
  stop(): void;
  /** How it ended, once it has. */
  ended: Promise<RunOutcome>;
}

// The runs this tab runs, by graph id. Module-level, so a run outlives the page that started it:
// navigating inside the app keeps it running, and opening the page again finds it, with its Stop.
const live = new Map<string, LiveRun>();
const listeners = new Set<() => void>();

function changed() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

// The runs this tab started whose end no graph page has taken yet. A run can end before the page
// that shows it has seen it under way — New graph's, a few seconds long, ends while the page it
// opens is still loading — and the page still owes it the way on: Discover (`takeRun`).
const untaken = new Set<string>();

/**
 * Whether this tab ran graph `id` and no page has taken that run's end yet; taking it. The graph's
 * page asks once the graph has ended: a run it was opened for, however fast, opens what it wrote,
 * and the same page opened later from the list does not. *What would reverse it:* a run another
 * tab starts that this one should follow — then the page needs the server's word, not the tab's.
 */
export function takeRun(id: string): boolean {
  return untaken.delete(id);
}

/** The run this tab runs for graph `id`, if any. */
export function useLiveRun(id: string): LiveRun | undefined {
  return useSyncExternalStore(
    subscribe,
    () => live.get(id),
    () => undefined,
  );
}

const STOPPED = "Stopped";

/**
 * Run `graph` here — the server has made this caller its runner (`POST /v1/graphs/{id}/run`). The browser
 * is the worker: it compiles the program and writes its plan's tables as GraphAr on the page's engine
 * (`runInto`), or imports the RDF files the graph names (`importInto`) — sources read and the graph written through credentials keasy vends to the runner
 * alone — holding the lease while it does, and reports how it ended. Only ever called from an explicit
 * Run — the graph page's, or the assistant's build; opening a page never runs anything. Answers how the
 * run ended — the one already under way here, when there is one.
 */
export function startRun(graph: Schemas["Graph"]): Promise<RunOutcome> {
  const graphId = graph.id;
  const { script: program, documents = {}, import: spec } = graph;
  const running = live.get(graphId);
  if (running) return running.ended;
  if (!program && !spec) return Promise.resolve({ status: "failed", problem: new Error("The graph has no program to run") });

  untaken.add(graphId);
  const run = new AbortController();
  const stop = () => run.abort(new DOMException(STOPPED, "AbortError"));
  const held = lease(graphId, { onStopAsked: stop });
  // The graph is written: from here on a failure is keasy's record of it, never the run's.
  let ran = false;
  // A closed tab stops the run; it cannot report, so the server's lease sweep ends the graph.
  const closing = () => run.abort(new DOMException("The tab closed", "AbortError"));
  window.addEventListener("pagehide", closing);
  held.hold();

  const ended = (async (): Promise<RunOutcome> => {
    try {
      // `runInto` reads every document and source the program names through the host, writes the
      // graph under the graph, or throws — on the engine's worker, so the page paints and its Stop is
      // pressable while it does. What the graph holds, the graph says: keasy records only that the
      // run completed, and asks again for as long as the lease is ours.
      const page = await engine({ signal: run.signal });
      const into = { job: graphId };
      if (spec) await importInto(spec, { host, engine: page, into, signal: run.signal });
      else await runInto({ script: program!, documents }, { host, engine: page, into, signal: run.signal });
      ran = true;
      await held.report(() => reportStatus(graphId, { status: "completed" }));
      return { status: "completed" };
    } catch (err) {
      if (ran) {
        // The output was written; only its report failed, and reporting a failure would be a lie.
        toastError(err, "The run finished, but keasy could not record it");
        return { status: "completed" };
      } else if (run.signal.aborted) {
        // Stopped — here, or asked from elsewhere and heard in a beat: say so. A closed tab cannot,
        // and the sweep ends the graph instead.
        if (run.signal.reason instanceof DOMException && run.signal.reason.message === STOPPED) {
          await held
            .report(() => reportStatus(graphId, { status: "cancelled" }))
            .catch((patchErr: unknown) => toastError(patchErr, "The run stopped, and could not be marked so"));
        }
        return { status: "cancelled" };
      } else {
        // The run failed — its `FossilError`, whose `problem` is the wire form — or never started:
        // the engine or fossil did not load. Asked again until the lease would lapse; after that the sweep
        // ends the graph anyway, as `graph/abandoned`, and the problem is said here.
        await held
          .report(() => reportStatus(graphId, { status: "failed", problem: wireOf(err) }))
          .catch((patchErr: unknown) => toastError(patchErr, "The run failed, and could not be marked failed"));
        return { status: "failed", problem: err };
      }
    } finally {
      held.release();
      window.removeEventListener("pagehide", closing);
      live.delete(graphId);
      changed();
      await invalidate("/v1/graphs", "/v1/graphs/{id}");
    }
  })();
  live.set(graphId, { stop, ended });
  changed();
  return ended;
}

/**
 * End a run of ours that no tab runs any more — the page that ran it reloaded or closed — as
 * `failed` with `graph/interrupted`, so it can be run again at once instead of waiting for the sweep.
 */
export async function markInterrupted(id: string): Promise<void> {
  await reportStatus(id, {
    status: "failed",
    // The server titles its own code.
    problem: { code: "graph/interrupted", detail: "The tab running it reloaded or closed before it finished.", data: {} },
  });
}
