"use client";

import { Button, Editable, EditableArea, EditableInput, EditablePreview, Field, FieldError, Input, ShellHeader } from "@kanzo-tech/ui";
import { ArrowLeft } from "lucide-react";
import { Link } from "@kanzo-tech/navigation/next";
import type { ReactNode } from "react";

/** The name being made: kanzo-ui's `Editable` as it draws it, with the screen's own state. */
export interface EditorName {
  value: string;
  onValueChange: (value: string) => void;
  /** What the name will be if nobody types one. */
  placeholder: string;
  /** What is wrong with it, said beside the field: a tooltip on a disabled button was the only place it was read. */
  error?: string | null;
  /** Controlled editing, for a screen that opens the field itself (New graph, on a refused name). */
  edit?: boolean;
  onEditChange?: (edit: boolean) => void;
}

/**
 * The one header of every screen that makes something — New graph, Import RDF, New connection,
 * Settings' Add model and Invite: back, the name, and the screen's actions at the end. The name is
 * editable when the thing made has one; a screen that names nothing (an invitation) gives the
 * header's words instead. Only kanzo-ui parts, as they come; what
 * differs between the screens is the arguments and the actions they pass.
 *
 * What would reverse it: a screen whose header needs more than back, a name and actions — then it
 * gets its own, rather than this one growing an option for it.
 */
export function EditorHeader({ back, name, children }: { back: { href: string; label: string }; name: EditorName | string; children: ReactNode }) {
  return (
    <ShellHeader className="h-14 min-w-0 flex-row items-center gap-2 px-3">
      <Button aria-label={back.label} asChild size="icon-sm" variant="ghost">
        <Link href={back.href}>
          <ArrowLeft />
        </Link>
      </Button>
      {typeof name === "string" ? (
        <span className="min-w-0 flex-1 truncate text-muted-foreground text-sm">{name}</span>
      ) : (
      <Field className="min-w-0 flex-1 items-center gap-2" invalid={!!name.error} orientation="horizontal">
      <Editable
        edit={name.edit}
        invalid={!!name.error}
        onEditChange={name.onEditChange && (({ edit }) => name.onEditChange?.(edit))}
        onValueChange={({ value }) => name.onValueChange(value)}
        placeholder={name.placeholder}
        translations={{ input: "Name", edit: "Rename" }}
        value={name.value}
      >
        <EditableArea>
          <EditableInput asChild>
            <Input autoComplete="off" spellCheck={false} />
          </EditableInput>
          <EditablePreview />
        </EditableArea>
      </Editable>
      {name.error && <FieldError className="min-w-0 shrink truncate text-xs" title={name.error}>{name.error}</FieldError>}
      </Field>
      )}
      <div className="ms-auto flex items-center gap-1.5">{children}</div>
    </ShellHeader>
  );
}
