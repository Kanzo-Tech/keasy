/**
 * The graph studio's draft — one program, its name, and the three settings that
 * are not in it.

 */

import { create } from "zustand";

import type { Program } from "@/lib/fossil/program";

/**
 * How the graph is made: its program written in the studio, or by the assistant's guided chat, or no
 * program at all — RDF imported as it is. The assistant and the import are pages of their own.
 */
export type CreationMode = "studio" | "assistant";

interface GraphEditorState {
  /** `null` until the editor has chosen how to write the program. */
  creationMode: CreationMode | null;

  script: string;
  /** The documents kept beside the program (`Program.documents`): the assistant's types, or none. */
  documents: Program["documents"];
  name: string;
  /** The connection the editor picks as the output destination. */
  sinkConnectionId: string | null;
  /** The output's folder under the sink; `null` follows the name's slug. */
  folder: string | null;

  setCreationMode: (mode: CreationMode | null) => void;
  setScript: (script: string) => void;
  /** A program and its documents, as the assistant hands one over. */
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
 * What a new program starts as: the three lines every program has, as comments to fill in, so the
 * studio opens on the shape of a program and not on a blank page. Kept apart from an edit: a program
 * still this is not saved as a draft.
 */
export const TEMPLATE = `// A graph from your files, in three steps.
//
// 1. The types the graph has, from a ShEx or SHACL document in a connection:
// type { Person } := io.shex("@my-connection/shapes.shex")
//
// 2. The rows they are made from — type @ to pick a file:
// PersonRow := io.csv("@my-connection/people.csv")
//
// 3. What each row is:
// People : Person(PersonRow.id) from PersonRow
//     name = PersonRow.name
`;

const EMPTY = {
  creationMode: null,
  script: TEMPLATE,
  documents: {},
  name: "",
  sinkConnectionId: null,
  folder: null,
};

export const useGraphEditorStore = create<GraphEditorState>((set) => ({
  ...EMPTY,

  setCreationMode: (creationMode) => set({ creationMode }),
  setScript: (script) => set({ script }),
  setProgram: ({ script, documents }) => set({ script, documents }),
  setName: (name) => set({ name }),
  setSinkConnectionId: (sinkConnectionId) => set({ sinkConnectionId }),
  setFolder: (folder) => set({ folder }),

  restoreDraft: ({ script, documents }, name, sinkConnectionId, folder) =>
    set({ script, documents, name, sinkConnectionId, folder, creationMode: "studio" }),
  reset: () => set(EMPTY),
}));
