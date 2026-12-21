import { ComponentHarness, type By, type TestElement } from "@kanzo-tech/testing";

const OPEN = /Find anything in the graph/;
const PLACEHOLDER = "Find anything in the graph…";
const MATCHES = /^([\d,]+) match(?:es)?\b/;

/**
 * **The Info panel's graph search** — `GraphSearch`, *Find anything in the graph*: a button that opens a
 * palette, a `dialog` round a `combobox`. What is typed filters the page as it is typed — a query such as
 * `country:Spain` is Mosaic's clause on the page from the first pause — and closing the palette keeps it.
 */
export class GraphSearch extends ComponentHarness {
  static readonly by: By = { role: "complementary", name: "Info panel" };

  /**
   * Searches `query`, waits for the palette's footer to count `count` matches, and closes the palette,
   * which leaves the search on the page as its clause; resolves with how many matched. The count
   * follows the typing, so a caller that knows it passes `count` — never the count of a query half typed.
   */
  async filter(query: string, count?: number): Promise<number> {
    const box = await this.box();
    await box.fill(query);
    const matched = await this.env.until(async () => {
      const [footer] = await this.env.rootElement.find({ text: MATCHES });
      if (!footer) return null;
      const found = Number(MATCHES.exec(await footer.text())?.[1]?.replace(/,/g, ""));
      return count === undefined || found === count ? found : null;
    }, `the search for ${query} matched ${count ?? "nothing"}`);
    await box.sendKeys("Escape");
    await this.env.until(async () => !(await this.field()), `the search for ${query} did not close`);
    return matched;
  }

  /** The search's field, opened from its trigger when it is not already open. */
  private async box(): Promise<TestElement> {
    if (!(await this.field())) await (await this.locatorFor({ role: "button", name: OPEN }, "the Info panel has no graph search")()).click();
    return this.env.until(() => this.field(), "the graph search did not open");
  }

  /** The palette's field — Ark's `combobox`, named by its placeholder — while it is open. */
  private async field(): Promise<TestElement | undefined> {
    return (await this.env.rootElement.find({ role: "combobox", name: PLACEHOLDER }))[0];
  }
}
