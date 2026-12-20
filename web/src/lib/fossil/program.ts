/**
 * What a graph runs: its program's text, and the shape documents keasy keeps beside it — the
 * server's `Graph.script` and `Graph.documents`, one value, so nothing runs the text without them.
 *
 * `documents` are by the reference the text writes: `{ "types.shexj": … }` for
 * `type { … } := io.shex("types.shexj")`. fossil's `open` takes them as they are, and reads every
 * other document the program names through the host. They are where the assistant's types live: a
 * source connection is read, never written, so the ShExJ fossil's `write` makes for a graph has no
 * store a credential reaches, and it is kept with the graph instead. What would reverse it is a
 * writable home every program's documents could live in — then they are files, and this a second
 * way to say so.
 */
export interface Program {
  script: string;
  documents: Readonly<Record<string, string>>;
}

/** A program that keeps no document: one written in the studio, which names its documents by connection. */
export function scriptOnly(script: string): Program {
  return { script, documents: {} };
}

/**
 * One string per program, the same for the same text and documents in any order: what a preview
 * is named by and a build is kept under, so a document changed is a program changed.
 */
export function programKey({ script, documents }: Program): string {
  return JSON.stringify([script, Object.entries(documents).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))]);
}
