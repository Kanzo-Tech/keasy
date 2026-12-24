"use client";

import { FieldGroup, Pref, ScrollArea } from "@kanzo-tech/ui";

/**
 * The graph's preferences in the order a reader decides them: where the points go, how they are
 * drawn, what they are called, how they are linked, and over what time. Each section opens with its
 * cards, every option a picture of what it does (`GraphSection` draws them), and the choices that
 * only matter under one card follow it — the axes under Map, the forces under Force, Label by under
 * Labels. The vignette, the dot grid and the list of gestures are left out: none is a choice about
 * the graph, and the panel is the graph's.
 *
 * `GraphRoot` above answers each list, so the panel names nothing but the preferences. The padding
 * is inside the scroll, not on it: on the area it sits outside the viewport, and a card at the edge
 * had its hover and focus ring cut off and a click on that strip lost. A section none of whose
 * preferences draws (Timeline, on a graph with no date) is not drawn either, nor the rule above
 * it: the rules are each section's top border, and an empty section is `:empty`. *What would reverse it:* a
 * preference a reader looks for here and does not find, which goes back into its section.
 */
const SECTIONS: readonly (readonly string[])[] = [
  ["graph.placement", "graph.x-by", "graph.y-by", "graph.cluster-by", "graph.gravity", "graph.repulsion", "graph.link-spring", "graph.link-distance", "graph.friction", "graph.cluster"],
  ["graph.marks"],
  ["graph.labels", "graph.title-by"],
  ["graph.edges", "graph.additive-links"],
  ["graph.time-by"],
];

export function GraphSettings() {
  return (
    <ScrollArea className="h-full" orientation="vertical">
      <div className="flex flex-col p-3">
        {SECTIONS.map((names) => (
          <FieldGroup className="gap-4 border-border border-t py-4 first:border-t-0 first:pt-0 empty:hidden" key={names[0]}>
            {names.map((name) => (
              <Pref key={name} name={name} />
            ))}
          </FieldGroup>
        ))}
      </div>
    </ScrollArea>
  );
}
