/**
 * The graph studio's draft — one program, its name, and its folder, which is not in it.
 */

import { create } from "zustand";

import type { Program } from "@/lib/fossil/program";

interface GraphEditorState {
  script: string;
  /** The documents kept beside the program (`Program.documents`): the assistant's types, or none. */
  documents: Program["documents"];
  name: string;
  /** The output's folder under the managed storage; `null` follows the name's slug. */
  folder: string | null;

  setScript: (script: string) => void;
  /** A program and its documents, as the Assistant writes one. */
  setProgram: (program: Program) => void;
  setName: (name: string) => void;
  setFolder: (folder: string | null) => void;

  restoreDraft: (program: Program, name: string, folder: string | null) => void;
  reset: () => void;
}

const EMPTY = {
  script: "",
  documents: {},
  name: "",
  folder: null,
};

export const useGraphEditorStore = create<GraphEditorState>((set) => ({
  ...EMPTY,

  setScript: (script) => set({ script }),
  setProgram: ({ script, documents }) => set({ script, documents }),
  setName: (name) => set({ name }),
  setFolder: (folder) => set({ folder }),

  restoreDraft: ({ script, documents }, name, folder) => set({ script, documents, name, folder }),
  reset: () => set(EMPTY),
}));
