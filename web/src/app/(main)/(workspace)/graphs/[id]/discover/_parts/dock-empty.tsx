import type { ReactNode } from "react";
import { EmptyDescription, EmptyHeader, EmptyIndicator, EmptyRoot } from "@kanzo-tech/ui";

/**
 * A dock panel with nothing to show yet, the same in every panel: the panel's own icon, the one its
 * switcher button wears, over one sentence that says what to do, centred in the space the panel
 * would fill. One component so the panels cannot drift apart, which they had: a title in one, a bare
 * line of text in another. *What would reverse it:* a panel whose empty state needs an action of its
 * own, which takes a button under the sentence here rather than a layout of its own.
 */
export function DockEmpty({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <EmptyRoot className="min-h-0 flex-1">
      <EmptyHeader>
        <EmptyIndicator>{icon}</EmptyIndicator>
        <EmptyDescription className="text-xs">{children}</EmptyDescription>
      </EmptyHeader>
    </EmptyRoot>
  );
}
