import { ComponentHarness, type By } from "@kanzo-tech/testing";

import { chooseOption, chooseRadio } from "./controls";

export type Labels = "None" | "Hover" | "Top" | "In view" | "All";

/**
 * **The Settings panel** — the graph's section of `@kanzo-tech/graph`'s preferences, as keasy docks
 * it: where its points come from (Placement, and the X and Y axes a Map reads), how the graph draws
 * (Point size, Labels, Edges), and the column the timeline under the graph counts (Timeline).
 */
export class SettingsPanel extends ComponentHarness {
  static readonly by: By = { role: "complementary", name: "Settings panel" };

  /** Places the points by two numeric columns — `{ x: "long", y: "lat" }` draws a map, north up. */
  async placement(placement: "Map", axes: { x: string; y: string }): Promise<void>;
  async placement(placement: "Force" | "Clustered"): Promise<void>;
  async placement(placement: "Force" | "Map" | "Clustered", axes?: { x: string; y: string }): Promise<void> {
    await chooseRadio(this.env, this.host, "Placement", placement);
    if (!axes) return;
    await chooseOption(this.env, this.host, "X axis", axes.x);
    await chooseOption(this.env, this.host, "Y axis", axes.y);
  }

  /** How much ink a point spends: Big is larger, so what a filter keeps stands out; Tiny is a dot, for a map of thousands. */
  pointSize(size: "Tiny" | "Small" | "Big"): Promise<void> {
    return chooseRadio(this.env, this.host, "Point size", size);
  }

  /** Whether links are drawn, and how: past a few thousand they are fog, and None is the answer. */
  edges(edges: "None" | "Straight" | "Curved"): Promise<void> {
    return chooseRadio(this.env, this.host, "Edges", edges);
  }

  /** Which points carry their title, each level adding to the last. */
  labels(level: Labels): Promise<void> {
    return chooseRadio(this.env, this.host, "Labels", level);
  }

  /** The column the timeline under the graph counts, filters by and plays forward; None draws none. */
  timeline(column: string): Promise<void> {
    return chooseOption(this.env, this.host, "Timeline", column);
  }
}
