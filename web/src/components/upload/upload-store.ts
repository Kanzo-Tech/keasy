"use client";

import { useSyncExternalStore } from "react";

/**
 * *Upload files*, asked for from anywhere — the palette, a connection's page, Import's drop — and drawn
 * once, by the shell. What asks may hand it files already dropped, a connection to put them in, and
 * what to do with them once they are in place.
 */
export interface UploadRequest {
  files?: File[];
  connection?: string;
  /** Called with each file as its program names it, `@Uploads/bruno/shop.ttl`; the dialog then closes. */
  onUploaded?: (references: string[]) => void;
}

let request: UploadRequest | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function openUpload(next: UploadRequest = {}) {
  request = next;
  emit();
}

export function closeUpload() {
  request = null;
  emit();
}

export function useUploadRequest(): UploadRequest | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => request,
    () => null,
  );
}
