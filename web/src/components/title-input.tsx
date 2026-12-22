"use client";

import type React from "react";
import { PencilIcon } from "lucide-react";
import { cn } from "@kanzo-tech/ui";

/**
 * A name edited where it is read, as Notion and Figma title a page: the page's heading, a field only
 * when it is clicked. Empty, it shows `placeholder` — the name it will be given — in the heading's
 * place, so there is nothing to fill in before going on.
 */
export function TitleInput({
  className,
  invalid,
  ref,
  ...props
}: Omit<React.ComponentProps<"input">, "size"> & { invalid?: boolean }) {
  return (
    <label className={cn("group relative flex min-w-0 max-w-[40%] shrink-0 items-center gap-1.5", className)}>
      <input
        aria-invalid={invalid || undefined}
        autoComplete="off"
        className={cn(
          "field-sizing-content min-w-16 max-w-[28rem] truncate rounded-md border border-transparent bg-transparent px-1.5 py-0.5 font-semibold text-base outline-none transition-colors",
          "placeholder:text-foreground/90 hover:border-border focus:border-ring focus:placeholder:text-muted-foreground",
          "aria-invalid:border-destructive",
        )}
        ref={ref}
        spellCheck={false}
        {...props}
      />
      <PencilIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
    </label>
  );
}
