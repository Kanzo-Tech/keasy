"use client";

/**
 * **What a model is sent, and through whom** — one list per use, said in Settings › Models, where an
 * admin connects them. `rows` is the stored limit, so it always says
 * the real one. A local connection's endpoint is on keasy's server's own network; any other is the
 * host it names.
 *
 * The Assistant's program goes as written, so whatever a person wrote in it goes with it — a file's
 * path, a URL, a value a filter compares to — and the list says so rather than promise less. fossil
 * reads storage through credentials it is vended, never ones written in the program, so a key has no
 * reason to be there; a URL someone wrote with one in it would still go.
 */
export function Shared({ rows }: { rows: number }) {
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
        keasy&apos;s server sends the endpoint of the model a member picks, with its connection&apos;s key:
      </p>
      <p>from Ask,</p>
      {ask}
      <p>from the Assistant, beside a graph&apos;s program,</p>
      {assistant}
      <p>The graph itself stays in the browser.</p>
    </div>
  );
}
