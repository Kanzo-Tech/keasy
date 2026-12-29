"use client";

/** Where a member picks the workspace's model: Ask's composer, or the Assistant's beside the program. */
export type Use = "ask" | "assistant";

/**
 * **What the workspace's model is sent, and through whom** — one list per use, said in full where an
 * admin sets the model (Settings › AI model, `use` left out: both) and again behind the badge under
 * each composer where a member picks it (`use`: that one). `rows` is the stored limit, so both always
 * say the real one.
 *
 * The Assistant's program goes as written, so whatever a person wrote in it goes with it — a file's
 * path, a URL, a value a filter compares to — and the list says so rather than promise less. fossil
 * reads storage through credentials it is vended, never ones written in the program, so a key has no
 * reason to be there; a URL someone wrote with one in it would still go.
 */
export function Shared({ host, rows, use }: { host: string; rows: number; use?: Use }) {
  const ask = (
    <ul className="list-disc ps-5">
      <li>the question as they wrote it;</li>
      <li>the graph&apos;s tables and columns, with each column&apos;s commonest values;</li>
      <li>
        up to {rows} {rows === 1 ? "row" : "rows"} of each query it runs. The member sees every row in the browser.
      </li>
    </ul>
  );
  const assistant = (
    <ul className="list-disc ps-5">
      <li>what they asked for, as they wrote it, and the paths of the files they picked;</li>
      <li>the program as written, with every file path, URL and value written in it, and each program the Assistant writes, with fossil&apos;s errors;</li>
      <li>the shape documents it imports, as written, and the column names of its files. No row of data.</li>
    </ul>
  );
  return (
    <div className="flex flex-col gap-2 text-sm">
      <p>
        When a member picks the workspace&apos;s model, keasy&apos;s server sends <strong>{host}</strong>, with the
        workspace&apos;s key:
      </p>
      {use === "ask" ? ask : use === "assistant" ? assistant : (
        <>
          <p>from Ask,</p>
          {ask}
          <p>from the Assistant, beside a graph&apos;s program,</p>
          {assistant}
        </>
      )}
      <p>The graph itself stays in the browser. The browser&apos;s model sends nothing.</p>
    </div>
  );
}

/** The host a base URL calls, or words for one that does not parse yet (an admin mid-typing). */
export function hostOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).host;
  } catch {
    return "this provider";
  }
}
