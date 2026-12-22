"use client";

import { useSyncExternalStore } from "react";

/**
 * The graphs this browser last opened in Discover, and a picture of each canvas as it was left:
 * what the dashboard's *Continue exploring* and its cards show. Kept in this browser, per workspace
 * (each workspace is its own origin), the way Figma keeps its recents before the server knows them.
 * What would move it to the server: a thumbnail other people should see too.
 */

const VISITS = "keasy:recent";
const THUMB = (id: string) => `keasy:thumb:${id}`;
const KEEP = 24;

export interface Visit {
  id: string;
  at: string;
}

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function read(): Visit[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(VISITS) ?? "[]");
    return Array.isArray(parsed) ? (parsed as Visit[]) : [];
  } catch {
    return [];
  }
}

let cache: Visit[] | null = null;
const snapshot = () => {
  if (cache === null) cache = read();
  return cache;
};

/** Remember that `id` was opened now. */
export function visit(id: string) {
  const next = [{ id, at: new Date().toISOString() }, ...snapshot().filter((v) => v.id !== id)].slice(0, KEEP);
  localStorage.setItem(VISITS, JSON.stringify(next));
  cache = next;
  emit();
}

/** Keep `dataUrl` as `id`'s picture; a full store keeps the one it had. */
export function remember(id: string, dataUrl: string) {
  try {
    localStorage.setItem(THUMB(id), dataUrl);
    emit();
  } catch {
    // Out of quota: the card shows no picture, which is what it showed before.
  }
}

export function thumbnail(id: string): string | null {
  return typeof localStorage === "undefined" ? null : localStorage.getItem(THUMB(id));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const NONE: Visit[] = [];

/** The visits, newest first; none on the server. */
export function useVisits(): Visit[] {
  return useSyncExternalStore(subscribe, snapshot, () => NONE);
}

/** `id`'s picture, kept current as Discover replaces it. */
export function useThumbnail(id: string | undefined): string | null {
  return useSyncExternalStore(
    subscribe,
    () => (id ? thumbnail(id) : null),
    () => null,
  );
}

/** The first background behind `el` that is painted. */
function backgroundOf(el: HTMLElement | null): string {
  for (let at = el; at; at = at.parentElement) {
    const color = getComputedStyle(at).backgroundColor;
    if (color && color !== "transparent" && !/rgba\(.*,\s*0\)$/.test(color)) return color;
  }
  return "#000";
}

/**
 * The canvas under `root` as a small webp: the WebGL layer the graph draws on (it keeps its buffer)
 * and the 2D layer of labels over it, on the page's background.
 */
export function capture(root: HTMLElement, width = 640): string | null {
  const all = [...root.querySelectorAll("canvas")];
  // The drawing is the largest canvas; a layer over it is one of its size.
  const first = all.reduce<HTMLCanvasElement | undefined>((big, c) => (!big || c.width * c.height > big.width * big.height ? c : big), undefined);
  if (!first || first.width === 0) return null;
  const layers = all.filter((c) => c.width === first.width && c.height === first.height);
  const scale = width / first.width;
  const out = document.createElement("canvas");
  out.width = width;
  out.height = Math.round(first.height * scale);
  const ctx = out.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = backgroundOf(root);
  ctx.fillRect(0, 0, out.width, out.height);
  // In the order they are stacked. A canvas is never asked for a context here: asking claims it.
  for (const layer of layers) ctx.drawImage(layer, 0, 0, out.width, out.height);
  const picture = out.toDataURL("image/webp", 0.7);
  // A canvas with nothing drawn on it compresses to almost nothing: not a picture worth keeping.
  return picture.length > 4000 ? picture : null;
}
