"use client";

/**
 * **What the workspace's model is sent, and through whom** — one list, said in full where an admin
 * sets the model (Settings › AI model) and again behind the line under Ask's composer where a member
 * picks it. `rows` is the stored limit, so both always say the real one.
 */
export function Shared({ host, rows }: { host: string; rows: number }) {
  return (
    <div className="flex flex-col gap-2 text-sm">
      <p>
        When a member picks the workspace&apos;s model, keasy&apos;s server sends <strong>{host}</strong>, with the
        workspace&apos;s key:
      </p>
      <ul className="list-disc ps-5">
        <li>the question as they wrote it;</li>
        <li>the graph&apos;s tables and columns, with each column&apos;s commonest values;</li>
        <li>
          up to {rows} {rows === 1 ? "row" : "rows"} of each query it runs. The member sees every row in the browser.
        </li>
      </ul>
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
