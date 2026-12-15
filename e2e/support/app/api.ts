import type { Page } from "@playwright/test";

import { type Example, rules } from "../seeds";
import { api } from "../stack/api";

/**
 * What keasy's API saves for a graph, written as the page's own editors write it, for a spec or a
 * demo that starts from a configured page rather than configuring it on camera.
 */

/** Saves the dev example's `rules.ttl` as the graph's rules, as dropping it on the rules' badge does. */
export async function saveRules(page: Page, graphId: string, example: Example): Promise<void> {
  await api(page).PUT("/v1/graphs/{id}/rules", {
    params: { path: { id: graphId } },
    body: { name: `${example}.ttl`, shapes: rules(example) },
  });
}

/**
 * A dashboard's pattern as the Dashboard view's `RelationPicker` builds it: the root type, then each
 * hop out of the last type — `[edge, type]` — every vertex named by its type with its first letter
 * lower, numbered where the pattern already names one so (`person`, `person2`).
 */
export function picked(root: string, hops: readonly (readonly [edge: string, type: string])[] = []): readonly object[] {
  const taken = new Set<string>();
  const vertex = (type: string) => {
    const base = type.charAt(0).toLowerCase() + type.slice(1);
    let as = base;
    for (let n = 2; taken.has(as); n++) as = `${base}${n}`;
    taken.add(as);
    return { as, type };
  };
  return [vertex(root), ...hops.flatMap(([edge, type]) => [{ edge, direction: "out" }, vertex(type)])];
}

/**
 * Saves `spec` as the graph's dashboard for `pattern` ({@link picked}), keyed as the Dashboard view
 * keys it — the pattern's JSON, `@kanzo-tech/mosaic`'s `patternKey` — as its editor does.
 */
export async function saveDashboard(page: Page, graphId: string, pattern: readonly object[], spec: unknown): Promise<void> {
  await api(page).PUT("/v1/graphs/{id}/dashboard", {
    params: { path: { id: graphId } },
    body: { spec: { byPattern: { [JSON.stringify(pattern)]: spec } } },
  });
}
