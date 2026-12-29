import type { Diagnostic, Plan, Profiled } from "@fossil-lang/types";
import { FossilError } from "@fossil-lang/types";
import type { FossilProgram } from "@fossil-lang/wasm";
import type { Engine } from "@kanzo-tech/mosaic/engine";

/**
 * keasy's one check of a program, the same for the editor's bar, the Assistant's `write` and Build:
 * its sources described on the page's engine (`describe` mounts each connection under the
 * credential the host vends), then fossil's diagnostics, and its plan when there is no error. It is
 * the run's own first half (`run.ts`), which is what decides whether a graph gets written.
 *
 * fossil checks a source's fields only once it has described it: until then `people.id` passes
 * whatever the file holds, and a source it could not describe is a warning at its call. keasy says
 * a program is valid only when it has read every column the program names, so a source left
 * undescribed is an error here, under fossil's code and words for why. What would reverse it is a
 * fossil whose checker refuses the fields of a source it has not described — then this is its
 * diagnostics as they are.
 */

/** What the page lends a check: the engine that reads the files. The credentials are the host's the program was opened with. */
export interface CheckIO {
  engine: Engine;
  signal?: AbortSignal;
}

/** A program checked: fossil's diagnostics with every undescribed source an error, each source's columns by its binding, and its plan when there was no error. */
export interface Checked {
  diagnostics: Diagnostic[];
  columns: Record<string, string[]>;
  plan?: Plan;
}

/** fossil's diagnostics, each source `described` left undescribed an error at its call. */
export function unreadAsErrors(diagnostics: readonly Diagnostic[], described: Pick<Profiled, "undescribed">): Diagnostic[] {
  const codes = new Set(described.undescribed.map((u) => u.problem.code));
  return diagnostics.map((d) => (d.severity === 2 && codes.has(d.code) ? { ...d, severity: 1 } : d));
}

/** Each described source's column names, by the binding the program reads it under. */
export function columnsOf(described: Pick<Profiled, "profile">): Record<string, string[]> {
  return Object.fromEntries(described.profile.sources.map((s) => [s.binding, (s.descriptor?.columns ?? []).map((c) => c.name)]));
}

/** `text` checked on `program`: its sources described, under the credentials its host vends, then fossil's diagnostics and plan. */
export async function check(program: FossilProgram, text: string, io: CheckIO): Promise<Checked> {
  program.update(text);
  const described = await program.describe({ engine: io.engine, options: { depth: "types" }, ...(io.signal ? { signal: io.signal } : {}) });
  const diagnostics = unreadAsErrors(await program.diagnostics(), described);
  const columns = columnsOf(described);
  if (diagnostics.some((d) => d.severity === 1)) return { diagnostics, columns };
  try {
    return { diagnostics, columns, plan: await program.compile() };
  } catch (error) {
    // A construct the query cannot express yet: the program is not one a run can write.
    if (!(error instanceof FossilError) || error.code === "run/does-not-compile") throw error;
    const at = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
    return { diagnostics: [...diagnostics, { uri: program.uri, range: at, severity: 1, code: error.code, title: error.problem.title, message: error.message } as Diagnostic], columns };
  }
}

/**
 * {@link check} on `program`, one call at a time: each call sets the program's text, so two that
 * overlapped would check each other's. `engine` is the page's, asked for with the call's signal.
 */
export function checkOn(program: FossilProgram, engine: (options: { signal?: AbortSignal }) => Promise<Engine>) {
  let queue: Promise<unknown> = Promise.resolve();
  return (text: string, signal?: AbortSignal): Promise<Checked> => {
    const next = queue.then(async () => check(program, text, { engine: await engine(signal ? { signal } : {}), ...(signal ? { signal } : {}) }));
    // The next call waits for this one to end, not to succeed: its failure is its own caller's.
    // eslint-disable-next-line no-restricted-syntax -- see above
    queue = next.catch(() => undefined);
    return next;
  };
}

/**
 * The program's plan, as a run takes it: its sources described, then compiled. Rejects with the
 * problem of the first source whose columns could not be read, or fossil's `run/does-not-compile`
 * with the program's errors — what {@link check} reports as diagnostics, refused instead.
 */
export async function compileChecked(program: FossilProgram, { engine, signal }: CheckIO): Promise<Plan> {
  const { undescribed } = await program.describe({ engine, options: { depth: "types" }, ...(signal ? { signal } : {}) });
  if (undescribed[0]) throw FossilError.from(undescribed[0].problem);
  return program.compile();
}
