"use client";

import { useSyncExternalStore } from "react";

/**
 * The graphs this browser last opened in Discover: what the dashboard's *Continue exploring* and the
 * order of its cards read. Kept in this browser, per workspace (each workspace is its own origin).
 */

const VISITS = "keasy:recent";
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

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const NONE: Visit[] = [];

/** The visits, newest first; none on the server. */
export function useVisits(): Visit[] {
  return useSyncExternalStore(subscribe, snapshot, () => NONE);
}
