"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Button,
  cn,
  Resizable,
  ResizablePanel,
  ResizableResizeTrigger,
  ShellAside,
  ShellHeader,
  Show,
} from "@kanzo-tech/ui";
import { CodeEditor, mergeControls } from "@kanzo-tech/ui/editor";
import { getChunks, getOriginalDoc, unifiedMergeView } from "@codemirror/merge";
import { fossil, uncheckedDiagnostic } from "@fossil-lang/codemirror-fossil";
import { lintGutter, linter } from "@codemirror/lint";
import { StateEffect } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { X } from "lucide-react";
import type { Diagnostic } from "@fossil-lang/types";
import type { FossilProgram } from "@fossil-lang/wasm";
import type { Program } from "@/lib/fossil/program";
import * as checker from "@/lib/fossil/checker";
import { useSourceDescriptors } from "./use-source-descriptors";
import { unreadAsErrors } from "@/lib/fossil/check";
import { fileCompletions } from "./file-completions";
import type { SourceFile } from "./sources";

/** The chrome a floating cluster wears — the same utilities the canvas controls use. */
const FLOATING = "rounded-lg border bg-card shadow-sm";

/** What the studio around the editor may do to the program. */
export interface EditorApi {
  /** Writes `text` over the selection and leaves the caret after it. */
  insert: (text: string) => void;
  /** Puts the caret at a zero-based line and character and scrolls it into view. */
  reveal: (line: number, character: number) => void;
  /**
   * The program the review is against, with the chunks kept so far in it (`@codemirror/merge`'s
   * `getOriginalDoc`); none, no review.
   */
  reviewed: () => string | null;
}

/**
 * A change under review: the program before it, drawn as `@codemirror/merge`'s unified diff over the
 * editor's text, each chunk kept or undone with `mergeControls`' buttons. `onChunks` hears how many
 * are left after each update; none left, the review is over.
 */
export interface Review {
  original: string;
  onChunks: (left: number) => void;
}

/**
 * The sources were described: fossil's answer about the same text has changed, so the linter asks
 * again. `forceLinting` does not: it only hurries a run a change already scheduled, so with no
 * keystroke after the columns arrive the editor kept the rows from before them, and a field no file
 * has read "Valid" (Ángel's `People.id`, 2026-12-29). `needsRefresh` is `@codemirror/lint`'s door
 * for a reason to lint that is not an edit. *What would reverse it:* `codemirror-fossil` linting
 * again when its program learns a source's columns.
 */
const Described = StateEffect.define<null>();
const relintOnDescribed = linter(null, { needsRefresh: (update) => update.transactions.some((t) => t.effects.some((e) => e.is(Described))) });

/** The program, with one panel beside it; the language layer is `fossil()` over the graph's program. */
export function StudioEditor({
  program,
  documents,
  onProgramChange,
  onDiagnostics,
  onEditor,
  onSave,
  files,
  rail,
  review = null,
}: {
  program: string;
  /** The documents kept beside it (`Program.documents`): the program is opened again when they change. */
  documents: Program["documents"];
  onProgramChange: (program: string) => void;
  /**
   * Every row of the last check — the ones the editor draws, each source whose columns could not be
   * read an error (`lib/fossil/check.ts`) — or the one row of a check that never answered; and
   * whether the program's sources are still being read, when no row can say the program is valid.
   */
  onDiagnostics: (rows: readonly Diagnostic[], state: { reading: boolean }) => void;
  /** The editor's API, again whenever the view behind it changes. */
  onEditor: (editor: EditorApi) => void;
  /** ⌘S in the editor: the page's save, which a key typed in an editable region never reaches. */
  onSave?: () => void;
  /** Every file the program may read, offered when `@` is typed. */
  files: () => Promise<readonly SourceFile[]>;
  /** The panel beside the program, under a header with its name and a close button; none, no rail. */
  rail: { label: string; onClose: () => void; content: React.ReactNode } | null;
  /** A change to keep or undo, chunk by chunk; none, the editor as it is. */
  review?: Review | null;
}) {
  const [view, setView] = useState<EditorView | null>(null);
  const [opened, setOpened] = useState<FossilProgram | null>(null);
  const [definition, setDefinition] = useState<string | null>(null);
  // fossil's rows as the linter last drew them.
  const [checked, setChecked] = useState<readonly Diagnostic[]>([]);

  useEffect(() => {
    let alive = true;
    void checker
      .graphProgram(documents)
      .then((p) => {
        if (alive) setOpened(p);
      })
      .catch((cause: unknown) => {
        if (alive) onDiagnostics([uncheckedDiagnostic(checker.GRAPH_URI, cause)], { reading: false });
      });
    return () => {
      alive = false;
    };
  }, [onDiagnostics, documents]);

  // `CodeEditor` reconfigures its language on the identity of `extensions`.
  const extensions = useMemo(
    () =>
      opened
        ? [
            // The gutter is a caller's to install (`CodeEditor` themes the lint UI, ships none of it).
            lintGutter(),
            relintOnDescribed,
            fileCompletions(files),
            fossil(opened, {
              // The program's own diagnostics, coded — a check that threw included, as the one
              // diagnostic the linter draws for it — so nothing reads "Valid" over a failed check.
              onDiagnostics: setChecked,
              // One pane: a definition in a shape document is reported, not jumped to.
              onNavigate: (target) =>
                setDefinition(
                  target === null
                    ? null
                    : `${target.uri}:${target.range.start.line + 1}:${target.range.start.character + 1}`,
                ),
            }),
          ]
        : [],
    [opened, files],
  );

  // The diff is the review's for its life: a new review is a new original, and the extensions with it.
  // A program written into an empty editor is all new: there is no chunk to weigh against another,
  // and Keep or Undo over one empty line said nothing. It is kept or undone whole, above the composer.
  const reviewing = useMemo(
    () =>
      review && review.original.trim() !== ""
        ? [
            unifiedMergeView({ original: review.original, mergeControls: mergeControls({ accept: "Keep", reject: "Undo" }) }),
            EditorView.updateListener.of((update) => review.onChunks(getChunks(update.state)?.chunks.length ?? 0)),
          ]
        : [],
    [review],
  );
  // ⌘S: the page's save, which changes only when whether there is anything to save does.
  const saveKey = useMemo(() => keymap.of([{ key: "Mod-s", run: () => (onSave?.(), true) }]), [onSave]);
  const all = useMemo(() => [...extensions, ...reviewing, saveKey], [extensions, reviewing, saveKey]);

  // Each `@conn/path` binding is described in the browser with a credential vended for its
  // connection; fossil types the program with it and warns at each source it could not describe.
  const { described, reading } = useSourceDescriptors(program, opened);
  useEffect(() => {
    if (described && view) view.dispatch({ effects: Described.of(null) });
  }, [described, view]);
  useEffect(() => {
    if (opened) onDiagnostics(unreadAsErrors(checked, described ?? { undescribed: [] }), { reading });
  }, [opened, checked, described, reading, onDiagnostics]);

  const editor = useMemo<EditorApi>(
    () => ({
      reviewed: () => (view && getChunks(view.state) ? getOriginalDoc(view.state).toString() : null),
      insert: (text) => {
        const v = view;
        if (!v) return;
        const { from, to } = v.state.selection.main;
        v.dispatch({
          changes: { from, to, insert: text },
          selection: { anchor: from + text.length },
        });
        v.focus();
      },
      reveal: (line, character) => {
        const v = view;
        if (!v) return;
        const row = v.state.doc.line(Math.min(line + 1, v.state.doc.lines));
        const anchor = Math.min(row.from + character, row.to);
        v.dispatch({
          selection: { anchor },
          effects: EditorView.scrollIntoView(anchor, { y: "center" }),
        });
        v.focus();
      },
    }),
    [view],
  );
  useEffect(() => onEditor(editor), [editor, onEditor]);

  const pane = (
    <>
      <CodeEditor
        basics
        chrome={false}
        className="min-h-0 flex-1"
        extensions={all}
        lineNumbers
        onChange={onProgramChange}
        // A placeholder, in the placeholder's ink, and gone at the first key: never text that reads as the program.
        placeholder="Type @ to pick a file"

        onView={setView}
        value={program}
        // A long line scrolls, as code editors do, and keeps its shape: a program's lines are read
        // as lines, and a wrapped one reads as two. The line numbers stay put as it scrolls.
        wrap={false}
      />

      <Show when={definition !== null}>
        <div className={cn(FLOATING, "absolute bottom-3 end-3 z-10 px-2 py-1 font-mono text-xs")}>
          defined at {definition}
        </div>
      </Show>
    </>
  );

  return (
    <Show
      fallback={<div className="relative flex min-h-0 flex-1 flex-col bg-background">{pane}</div>}
      when={rail !== null}
    >
      <Resizable
        className="min-h-0 flex-1"
        defaultSize={[70, 30]}
        panels={[
          { id: "editor", minSize: 40 },
          { id: "rail", minSize: 18 },
        ]}
      >
        <ResizablePanel className="flex min-w-0 flex-col overflow-hidden" id="editor">
          <div className="relative flex min-h-0 flex-1 flex-col bg-background">{pane}</div>
        </ResizablePanel>
        <ResizableResizeTrigger id="editor:rail" withHandle />
        <ResizablePanel className="flex min-h-0 min-w-0 flex-col" id="rail">
          <ShellAside
            aria-label={`${rail?.label} panel`}
            className="size-full min-h-0 border-s-0"
            side="end"
          >
            <ShellHeader className="h-9 flex-row items-center gap-2 px-3">
              <span className="font-medium text-sm">{rail?.label}</span>
              <Button
                aria-label="Close panel"
                className="-me-1 ms-auto"
                onClick={rail?.onClose}
                size="icon-sm"
                variant="ghost"
              >
                <X />
              </Button>
            </ShellHeader>
            <div className="min-h-0 flex-1 overflow-auto">{rail?.content}</div>
          </ShellAside>
        </ResizablePanel>
      </Resizable>
    </Show>
  );
}
