import { AnswerHarness, ComponentHarness, type By } from "@kanzo-tech/testing";

/** The composer's placeholder, which is its accessible name. */
const COMPOSER = "Ask about your data…";

/**
 * **The Ask panel** — keasy's dock panel round `@kanzo-tech/ai`'s data agent. Its answers are the
 * library's `AnswerCard`s, which `AnswerHarness` drives: `composer()` hands it over, narrowed to this
 * panel's composer.
 */
export class AskPanel extends ComponentHarness {
  static readonly by: By = { role: "complementary", name: "Ask panel" };

  /** The library's harness over the panel's composer and its answer cards. */
  composer(): Promise<AnswerHarness> {
    return this.locatorFor(AnswerHarness.with({ name: COMPOSER }))();
  }

  /**
   * Sends `question` without waiting for an answer card: for a model call that fails before one is
   * drawn, whose failure is the panel's `Problem`, not a card's.
   */
  async send(question: string): Promise<void> {
    const box = await this.locatorFor({ role: "textbox", name: COMPOSER }, "the panel has no composer")();
    await box.fill(question);
    await box.sendKeys("Enter");
  }

  /** Waits for the panel to take a question: its composer drawn, the workspace's model connected. */
  async warmUp(): Promise<void> {
    await this.locatorFor({ role: "textbox", name: COMPOSER }, "the panel has no composer: is a model connected?")();
  }
}
