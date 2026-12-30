import { inputs } from "@fossil-lang/wasm";
import { resolveDocuments } from "@fossil-lang/storage";
import { host } from "@/lib/fossil/host";
import type { Check, Read } from "./tasks/agent";

/**
 * What the Assistant reads beside a program, `text`, before it asks the model: the text of each
 * shape document it imports, and the column names of each file it reads. Both are fossil's own
 * reads: `inputs` says what the text names and `resolveDocuments` reads each document through the
 * host as fossil's `open` does; the columns are those keasy's one check described (`check`, the
 * same the `write` tool and Build ask), so the agent is told no column the check did not read.
 * Nothing the files hold is kept but their column names.
 */
export function contextReader(check: Check): Read {
  return async (text, signal) => {
    const named = await inputs(text, { host, signal });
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
    return { documents, columns: (await check(text, signal)).columns };
  };
}
