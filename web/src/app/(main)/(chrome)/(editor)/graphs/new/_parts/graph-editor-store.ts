/**
 * The graph studio's draft — one program, its name, and the three settings that
 * are not in it.

 */

import { create } from "zustand";

import type { Program } from "@/lib/fossil/program";

interface GraphEditorState {
  script: string;
  /** The documents kept beside the program (`Program.documents`): the assistant's types, or none. */
  documents: Program["documents"];
  name: string;
  /** The connection the editor picks as the output destination. */
  sinkConnectionId: string | null;
  /** The output's folder under the sink; `null` follows the name's slug. */
  folder: string | null;

  setScript: (script: string) => void;
  /** A program and its documents, as the Assistant writes one. */
  setProgram: (program: Program) => void;
  setName: (name: string) => void;
  setSinkConnectionId: (id: string | null) => void;
  setFolder: (folder: string | null) => void;

  restoreDraft: (
    program: Program,
    name: string,
    sinkConnectionId: string | null,
    folder: string | null,
  ) => void;
  reset: () => void;
}

/**
 * What a new program starts as: one line on the two ways to begin it, so the editor does not open
 * blank and does not explain Fossil either — the Assistant beside it writes a whole one. Kept apart
 * from an edit: a program still this is not saved as a draft.
 */
export const TEMPLATE = `// Type @ to pick a file, or add files in the Assistant and it writes the program.
`;

const EMPTY = {
  script: TEMPLATE,
  documents: {},
  name: "",
  sinkConnectionId: null,
  folder: null,
};

export const useGraphEditorStore = create<GraphEditorState>((set) => ({
  ...EMPTY,

  setScript: (script) => set({ script }),
  setProgram: ({ script, documents }) => set({ script, documents }),
  setName: (name) => set({ name }),
  setSinkConnectionId: (sinkConnectionId) => set({ sinkConnectionId }),
  setFolder: (folder) => set({ folder }),

  restoreDraft: ({ script, documents }, name, sinkConnectionId, folder) =>
    set({ script, documents, name, sinkConnectionId, folder }),
  reset: () => set(EMPTY),
}));
