import { bindingName, inputs, profile } from "@fossil-lang/wasm";
import { resolveDocuments } from "@fossil-lang/storage";
import { engine } from "@kanzo-tech/mosaic/engine";
import { host } from "@/lib/fossil/host";
import type { Context } from "./tasks/agent";

/**
 * What the Assistant reads beside a program, `text`, before it asks the model: the text of each
 * shape document it imports, and the column names of each file it reads. Both are fossil's own
 * reads: `inputs` says what the text names, `resolveDocuments` reads each document through the
 * host as fossil's `open` does, and `profile` describes each file at its `types` depth, one query a
 * file, on the page's engine. Nothing the files hold is kept but their column names.
 */
export async function readContext(text: string, signal?: AbortSignal): Promise<Context> {
  const named = await inputs(text, { host, signal });
  const data = named.flatMap((i) => (i.role === "data" && i.format !== undefined ? [{ format: i.format, reference: i.key, ...(i.option === undefined ? {} : { option: i.option }) }] : []));
  const schema = named.filter((i) => i.role === "schema");
  const documents: Record<string, string> = {};
  if (schema.length > 0) {
    let missing = schema.map((i) => ({ key: i.key, location: i.location, reference: i.key, ...(i.connection === undefined ? {} : { connection: i.connection }) }));
    await resolveDocuments(
      {
        setConnections: () => undefined,
        missingDocuments: () => missing,
        registerDocument: (key, read) => {
          documents[key] = read;
          missing = missing.filter((d) => d.key !== key);
        },
      },
      host,
      { signal },
    );
  }
  const columns: Record<string, string[]> = {};
  if (data.length > 0) {
    const described = await profile(data, { host, engine: await engine({ signal }), options: { depth: "types" }, signal });
    // A profile names each source by fossil's binding for its file.
    for (const ref of data) {
      const binding = await bindingName(ref.reference, { signal });
      const source = described.profile.sources.find((s) => s.binding === binding);
      if (source) columns[ref.reference] = source.columns.map((c) => c.name);
    }
  }
  return { documents, columns };
}
