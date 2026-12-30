import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";

import { runToCompletion } from "./fixtures";

/**
 * The dev seeds `make seed` fetches, one folder each under infra/dev/demos/ (what the Demos
 * connection shows) or infra/dev/examples/ (what only the suite reads), and the program that maps
 * each one (`mapping.fossil`) — read from the tree, never retyped, so a new one is a new folder and
 * nothing here.
 */
const SEEDS = ["demos", "examples"].map((kind) => fileURLToPath(new URL(`../../infra/dev/${kind}/`, import.meta.url)));

/** Each seed's folder, by its name: every folder under either with a `mapping.fossil`. */
const FOLDERS = new Map(
  SEEDS.flatMap((dir) =>
    readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(join(dir, entry.name, "mapping.fossil")))
      .map((entry) => [entry.name, join(dir, entry.name)] as const),
  ),
);

/** The seeds' names. */
export const EXAMPLES: readonly string[] = [...FOLDERS.keys()].sort();

/**
 * A dev example by its folder's name (`"snb"`, `"openflights"`, …). A string rather than a union,
 * as the folders are what list them: an unknown name fails at once, naming the ones there are.
 */
export type Example = string;

/** A file of the dev example `example`, by its name in the example's folder. */
function read(example: Example, file: string): string {
  const folder = FOLDERS.get(example);
  if (!folder) throw new Error(`no dev seed "${example}" under infra/dev/ (there are: ${EXAMPLES.join(", ")})`);
  return readFileSync(join(folder, file), "utf8");
}

/** The program that maps the dev example `example`. */
export function mapping(example: Example): string {
  return read(example, "mapping.fossil");
}

/** The rules the dev example `example` is checked against (`rules.ttl`, SHACL), as the rules' badge takes them. */
export function rules(example: Example): string {
  return read(example, "rules.ttl");
}

/**
 * A graph of the dev example `example`, named `name`, run to completion by the browser on `page`
 * (which must be signed in), within `within` ms. A built graph is written once, so each call builds
 * its own: one found by name could be a graph an older writer built.
 */
export async function seedGraph(
  page: Page,
  example: Example,
  { name, within = 10 * 60_000 }: { name: string; within?: number },
): Promise<string> {
  return runToCompletion(page, { name, script: mapping(example), within });
}
