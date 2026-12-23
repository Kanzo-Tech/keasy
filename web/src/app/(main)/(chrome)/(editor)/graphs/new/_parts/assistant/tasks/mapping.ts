/**
 * **The mapping** — docs/design/assistant.md, *The three Tasks*. The program is fossil's: `write`
 * answers the one program the schema implies, as W3C's Direct Mapping reads a database's keys — the
 * types declared under the workspace's IRIs, the sources bound, one mapping per table with a key and
 * one more per relation read across a link file, and the tables it left out — so there is
 * nothing a model would add but mistakes and tokens. fossil's checker reads it as it reads any
 * program, and is the proof. The person never has to read it.
 */

import type { Diagnostic as FossilDiagnostic, Engine, Host, Schema } from "@fossil-lang/types";
import { type FossilProgram, open, write } from "@fossil-lang/wasm";
import { ClientError } from "@/lib/errors";
import { programKey, type Program } from "@/lib/fossil/program";

/**
 * What the program's types are imported from: the ShExJ `write` makes beside it, kept with the
 * graph (`Program.documents`), never in a store.
 */
export const TYPES_DOCUMENT = "types.shexj";

/** fossil's word on a program: every diagnostic of a check of `program`. */
export type Check = (program: Program, signal?: AbortSignal) => Promise<readonly FossilDiagnostic[]>;

/**
 * fossil's checker over the page's engine: one program, opened on the first check and described
 * once — the sources do not change between models — then each check is an update and a check. A
 * check whose documents differ opens it again, because a document is read once, at open. `close`
 * frees it.
 */
export function fossilCheck({ host, engine, uri = "assistant.fossil" }: { host: Host; engine: Engine; uri?: string }): Check & { close: () => void } {
  let opened: { documents: string; program: Promise<FossilProgram> } | undefined;
  const opening = (program: Program, signal?: AbortSignal) => {
    const documents = programKey({ script: "", documents: program.documents });
    const next = open(uri, { host, text: program.script, documents: program.documents, signal }).then(async (p) => {
      await p.describe({ engine, options: { depth: "types" }, signal });
      return p;
    });
    const was = opened;
    opened = { documents, program: next };
    void was?.program.then((p) => p.close(), () => undefined);
    // A failed open is forgotten, so the next check opens again rather than inherit it.
    next.catch(() => {
      if (opened?.program === next) opened = undefined;
    });
    return next;
  };
  const check = async (program: Program, signal?: AbortSignal) => {
    const same = opened?.documents === programKey({ script: "", documents: program.documents });
    const p = await (same ? opened!.program : opening(program, signal));
    p.update(program.script);
    return (await p.diagnostics()).filter((d) => d.uri === uri);
  };
  return Object.assign(check, { close: () => void opened?.program.then((p) => p.close(), () => undefined) });
}

/** What {@link writeProgram} answers: the program, and the tables it left out, by source. */
export interface Mapped {
  program: Program;
  leftOut: readonly string[];
}

/**
 * The program `schema` implies (`write`), every IRI under `base`, with the types it imports kept
 * beside it as {@link TYPES_DOCUMENT}, checked by fossil: an error in it is a schema the files do
 * not hold, and thrown.
 */
export async function writeProgram(schema: Schema, { base, check, signal }: { base: string; check: Check; signal?: AbortSignal }): Promise<Mapped> {
  const written = await write(schema, { base, document: TYPES_DOCUMENT, signal });
  const program: Program = { script: written.program, documents: { [TYPES_DOCUMENT]: written.shapes } };
  const errors = (await check(program, signal)).filter((d) => d.severity === 1);
  if (errors.length === 0) return { program, leftOut: written.left_out ?? [] };
  throw new ClientError(
    "task/unheld",
    "The program written for these files does not compile.",
    errors.map((d) => `Line ${d.range.start.line + 1}: ${d.message}`).join(" "),
  );
}
