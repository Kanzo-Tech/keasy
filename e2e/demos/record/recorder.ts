import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test, type Page } from "@playwright/test";
import { playwright, type HarnessEnvironment } from "@kanzo-tech/testing";

import { api } from "../../support/stack/api";
import { CURSOR, GLIDE, ROLLING, gliding } from "./cursor";
import { encode, ffmpeg } from "./encode";
import { TAIL, hold, readingTime } from "./pace";

/**
 * A product demo: a Playwright test that records a story, step by step. `make demo` lists them by
 * these titles (`<name>: <description>`) and records one, or all, in light and dark.
 *
 * A demo is declared, as e2e/demos/STORYBOARD.md writes it: `arrange` sets the page up off camera,
 * and each step is a **subtitle**, an **action** and a **check**. The subtitle leads its step: it is up
 * before the action starts and stays until the next one replaces it. The action is a harness's or a
 * page object's, in data (a brush over 1985–1989, a lasso in long/lat), and it resolves on the state it
 * caused. The check asserts what must be true after it, so a take whose page did something else fails
 * rather than recording it. `hold` is the only time a demo spends on the clock, and it is the
 * viewer's: the subtitle is read while it leads its action (`LEAD`), and the rest of its reading time
 * (`readingTime`) is held once the action's result is on screen, so a slow action never eats into it.
 * After the last step the page is held still for `TAIL`, its subtitle gone, before the cut.
 *
 * The subtitles are the Screencast API's `showOverlay` (`subtitle`). The cursor is the page's own
 * (`CURSOR`): the API's `showActions` also draws a box round each target and a title for each action,
 * inside a closed shadow root, so neither can be hidden, and the subtitles already say what happens.
 * `showChapter` is not used either: it is a card centred on a blurred page, which hides the very
 * thing the demo shows.
 *
 * The video is not the API's own file. `start({ path })` writes VP8 WebM at about 1 Mbit/s, which
 * blurs a UI's small text. `onFrame` hands over each frame as a high-quality JPEG with its timestamp
 * instead, and ffmpeg encodes them, at their own timing, to H.264.
 *
 * The viewport is 1600×900, not 1920×1080, so the UI's text is larger once the video sits in a page.
 * Frames are capped at the viewport's CSS size (a device scale factor adds nothing to them), and a
 * CSS zoom to get more is wrong: the API draws its cursor and labels in unzoomed coordinates, so
 * they land off the elements they point at.
 */

/** Where a recording lands: e2e/demos/out/, beside the demos. */
const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "out");
/** The repository's root, where `docker compose` finds the dev stack. */
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
/** The viewport, and the video's frame: the same, so nothing is scaled. */
const SIZE = { width: 1600, height: 900 };

/**
 * The dev server's furniture, which is not the product: Next's dev indicator (its "N Issues" badge
 * lives in `nextjs-portal`) and React Query's devtools button, hidden in the page, so a demo touches
 * no container.
 */
const FURNITURE = () => {
  const hide = () => {
    const style = document.createElement("style");
    style.textContent = "nextjs-portal, .tsqd-parent-container { display: none !important; }";
    document.documentElement.appendChild(style);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", hide);
  else hide();
};

/** How long a demo waits for any state — a view over a whole seed, a local model's answer — to come. */
export const STATE_TIMEOUT = 120_000;

/** How long a subtitle is up before its step's action starts: it leads, the cursor follows. */
const LEAD = 1400;

/**
 * Where a demo's subtitles sit: centred at the foot, centred at the top, or at the foot's left, beside
 * the app's rail and above its footer — over the last lines of an editor, where a chat holds the
 * right and the program's head is what is read.
 */
export type Subtitles = "top" | "bottom" | "bottom-left";

const PLACES: Record<Subtitles, string> = {
  top: "left:50%;top:96px;transform:translateX(-50%);max-width:80%",
  bottom: "left:50%;bottom:96px;transform:translateX(-50%);max-width:80%",
  "bottom-left": "left:88px;bottom:56px;max-width:52%",
};

/** A subtitle: one line, dark, at `at`, the same on either theme. */
function subtitle(text: string, at: Subtitles): string {
  const escaped = text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  return `<div style="position:fixed;${PLACES[at]};padding:12px 22px;border-radius:14px;background:rgba(12,16,13,.86);color:#f2fff6;font:600 22px/1.3 Inter,ui-sans-serif,system-ui,sans-serif;letter-spacing:-.01em;text-align:center;box-shadow:0 8px 30px rgba(0,0,0,.25);pointer-events:none">${escaped}</div>`;
}
const THEMES = ["light", "dark"] as const;
type Theme = (typeof THEMES)[number];

/** What `arrange` and the steps act on: the page, and the harness environment over it. */
export interface Stage {
  page: Page;
  env: HarnessEnvironment;
}

/** One step of a demo, as the storyboard's table writes it. */
export interface Step {
  /** What the viewer reads, at most ~60 characters. Up before the action, until the next step's. */
  subtitle: string;
  /** What the step does — a harness or page-object call. None: the step is a reading of the page. */
  action?: () => Promise<unknown>;
  /** What must be true after it; a failure fails the take, and nothing of it is kept. */
  check: () => Promise<void>;
  /** Take the poster after this step's check: `<name>-<theme>.png`, a lossless still. */
  poster?: boolean;
}

export interface Demo<T> {
  /** Before the camera rolls: open the page and set it up; what it returns is handed to `steps`. */
  arrange(stage: Stage): Promise<T>;
  /** The story. A demo has no title card, at the start or the end: only the steps' subtitles. */
  steps(arranged: T, stage: Stage): readonly Step[];
  /** Where the subtitles sit: at the bottom, unless what the demo shows is there (a chat's composer). */
  subtitles?: Subtitles;
}

/** `DEMO_THEME=light|dark` records one side; unset, both. The app follows `prefers-color-scheme`
 * while nothing is stored (`KanzoThemeProvider`), so `colorScheme` is the theme switch. */
function themes(): readonly Theme[] {
  const one = process.env.DEMO_THEME;
  if (!one) return THEMES;
  if (!THEMES.includes(one as Theme)) throw new Error(`DEMO_THEME is light or dark, not ${one}`);
  return [one as Theme];
}

export function demo<T>(name: string, description: string, { arrange, steps, subtitles = "bottom" }: Demo<T>) {
  // eslint-disable-next-line playwright/expect-expect -- the checks are the steps', run in order by `take`
  test(`${name}: ${description}`, async ({ browser, baseURL }) => {
    // A first run builds the dev server's pages and runs the graph; a recording is minutes, not seconds.
    test.setTimeout(20 * 60_000);
    ffmpeg("-version");
    mkdirSync(OUT, { recursive: true });

    for (const theme of themes()) {
      const context = await browser.newContext({
        baseURL,
        storageState: ".auth/editor.json",
        viewport: SIZE,
        deviceScaleFactor: 1,
        colorScheme: theme,
      });
      await context.addInitScript(CURSOR, GLIDE);
      await context.addInitScript(FURNITURE);
      const page = await context.newPage();
      // Before anything loads: the charts and the canvas register with the hook as they mount. A demo
      // waits on views over whole seeds, so a state is given two minutes to come.
      const stage: Stage = { page, env: await playwright(page, { timeout: STATE_TIMEOUT }) };
      const file = join(OUT, `${name}-${theme}`);
      const frames = `${file}.frames`;
      const chapters: { text: string; start: number; end: number }[] = [];
      const before = await graphIds(page);
      try {
        const arranged = await arrange(stage);
        rmSync(frames, { recursive: true, force: true });
        mkdirSync(frames);
        const shot = await take(page, frames, `${file}.png`, steps(arranged, stage), chapters, subtitles);
        encode(frames, shot, `${file}.mp4`);
        writeFileSync(`${file}.chapters.json`, `${JSON.stringify(chapters, null, 2)}\n`);
      } finally {
        // A take leaves nothing behind, failed or not: the graphs it built, so the workspace's table
        // holds what it held before (Ángel's own graph, 2026-12-30), and its frames, hundreds of JPEGs.
        await removeGraphs(page, before);
        await context.close();
        rmSync(frames, { recursive: true, force: true });
      }
    }
  });
}

/** The workspace's graphs, by id. */
async function graphIds(page: Page): Promise<Set<string>> {
  const { data } = await api(page).GET("/v1/graphs");
  return new Set((data ?? []).map((g) => g.id));
}

/** The dev stack's sink (infra/dev/bootstrap.json's *Sinks*): the one place a take's output is removed from. */
const DEV_SINK = "s3://keasy-dev/output/";

/**
 * Deletes every graph that is not among `before`, once its run has ended — a running graph refuses
 * deletion (`graph/still-running`); one still running after three minutes is left, and named — and
 * then its output: deleting a graph leaves its files. Only a folder under the dev stack's sink, the
 * graph's own (no two graphs share one), removed through the compose `s3-init` service's AWS CLI,
 * which holds the bucket's dev keys; the server has no route that deletes a file. Anything else is
 * named and left. *What would reverse it:* a route that deletes a graph's output with it.
 */
async function removeGraphs(page: Page, before: ReadonlySet<string>) {
  const made = async () => ((await api(page).GET("/v1/graphs")).data ?? []).filter((g) => !before.has(g.id));
  for (const until = Date.now() + 3 * 60_000; Date.now() < until && (await made()).some((g) => g.status === "running"); ) {
    await new Promise((settle) => setTimeout(settle, 5_000));
  }
  for (const g of await made()) {
    if (g.status === "running") {
      console.warn(`demo: left ${g.name ?? g.id}, still running`);
      continue;
    }
    await api(page).DELETE("/v1/graphs/{id}", { params: { path: { id: g.id } } });
    // Exactly `{DEV_SINK}{its folder}/`, the folder one segment and not empty, or nothing is removed:
    // never the sink itself, never a path the take did not make.
    const folder = g.folder ?? "";
    const output = g.output ?? "";
    if (!/^[a-z0-9][a-z0-9-]*$/.test(folder) || output !== `${DEV_SINK}${folder}/`) {
      if (output) console.warn(`demo: left ${output}, not ${DEV_SINK}<folder>/ of a graph the take built`);
      continue;
    }
    try {
      execFileSync("docker", ["compose", "run", "--rm", "--no-deps", "--entrypoint", "aws", "s3-init", "s3", "rm", "--recursive", "--only-show-errors", output], {
        cwd: REPO,
        stdio: ["ignore", "ignore", "inherit"],
      });
    } catch {
      console.warn(`demo: left ${output}: the compose stack's s3-init could not remove it`);
    }
  }
}

/** Records `steps` on `page`: the frames into `frames`, the poster to `poster`, the subtitles' times into `chapters`. */
async function take(
  page: Page,
  frames: string,
  poster: string,
  steps: readonly Step[],
  chapters: { text: string; start: number; end: number }[],
  at: Subtitles,
): Promise<{ name: string; at: number }[]> {
  const shot: { name: string; at: number }[] = [];
  const began = Date.now();
  const now = () => (Date.now() - began) / 1000;
  // The cursor draws from here on: what `arrange` clicked off camera left nothing to see.
  await page.evaluate((flag) => Object.assign(window, { [flag]: true }), ROLLING);
  await page.screencast.start({
    size: SIZE,
    quality: 95,
    onFrame: ({ data, timestamp }) => {
      const frame = `${String(shot.length).padStart(6, "0")}.jpg`;
      writeFileSync(join(frames, frame), data);
      shot.push({ name: frame, at: timestamp });
    },
  });
  let shown: { dispose(): Promise<void> } | undefined;
  await gliding(page, async () => {
    for (const step of steps) {
      // The subtitle leads its step, and stays until the next replaces it.
      await shown?.dispose();
      const last = chapters.at(-1);
      if (last) last.end = now();
      chapters.push({ text: step.subtitle, start: now(), end: now() });
      shown = await page.screencast.showOverlay(subtitle(step.subtitle, at));
      await hold(LEAD);
      await step.action?.();
      await step.check();
      if (step.poster) await page.screenshot({ path: poster });
      // The action's own time is watched, not read: the words are read while they lead it, and what
      // they caused stays on screen for the rest of their reading time once it is there.
      await hold(readingTime(step.subtitle) - LEAD);
    }
  });
  await shown?.dispose();
  chapters.at(-1)!.end = now();
  // The result, held still before the cut, with no subtitle over it.
  await hold(TAIL);
  await page.screencast.stop();
  return shot;
}
