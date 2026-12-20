/**
 * The graph studio's draft — one program, its name, and the three settings that
 * are not in it.

 */

import { create } from "zustand";

/**
 * How the graph is made: its program written in the studio, or by the assistant's guided chat, or no
 * program at all — RDF imported as it is. The assistant and the import are pages of their own.
 */
export type CreationMode = "studio" | "assistant" | "import";

interface GraphEditorState {
  /** `null` until the editor has chosen how to write the program. */
  creationMode: CreationMode | null;

  script: string;
  name: string;
  /** The connection the editor picks as the output destination. */
  sinkConnectionId: string | null;
  /** The output's folder under the sink; `null` follows the name's slug. */
  folder: string | null;

  setCreationMode: (mode: CreationMode | null) => void;
  setScript: (script: string) => void;
  setName: (name: string) => void;
  setSinkConnectionId: (id: string | null) => void;
  setFolder: (folder: string | null) => void;

  restoreDraft: (
    script: string,
    name: string,
    sinkConnectionId: string | null,
    folder: string | null,
  ) => void;
  reset: () => void;
}

const EMPTY = {
  creationMode: null,
  script: "",
  name: "",
  sinkConnectionId: null,
  folder: null,
};

export const useGraphEditorStore = create<GraphEditorState>((set) => ({
  ...EMPTY,

  setCreationMode: (creationMode) => set({ creationMode }),
  setScript: (script) => set({ script }),
  setName: (name) => set({ name }),
  setSinkConnectionId: (sinkConnectionId) => set({ sinkConnectionId }),
  setFolder: (folder) => set({ folder }),

  restoreDraft: (script, name, sinkConnectionId, folder) =>
    set({ script, name, sinkConnectionId, folder, creationMode: "studio" }),
  reset: () => set(EMPTY),
}));
