"use client";

import type { ReactNode } from "react";
import { SectionBody, SectionRoot } from "@kanzo-tech/ui";
import { PageTitle } from "@/components/page-title";
import { EditorHeader, type EditorName } from "@/app/(main)/(chrome)/(member)/_parts/editor-header";

/**
 * A settings screen that makes something — invite, a credential —, laid out as New connection is:
 * `EditorHeader` (back, the name, the actions), then the title and the form at the full width.
 * No dialog: Ángel prefers a screen of its own.
 */
export function MakeScreen({
  back,
  name,
  actions,
  title,
  description,
  onSubmit,
  children,
}: {
  back: { href: string; label: string };
  name: EditorName | string;
  actions: ReactNode;
  title: string;
  description: ReactNode;
  /** What the header's submit button does; the form does not submit itself. */
  onSubmit: () => void;
  children: ReactNode;
}) {
  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <EditorHeader back={back} name={name}>
        {actions}
      </EditorHeader>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <SectionRoot fill={false}>
          <PageTitle description={description} title={title} />
          <SectionBody className="gap-8" scale="page">
            {children}
          </SectionBody>
        </SectionRoot>
      </div>
    </form>
  );
}
