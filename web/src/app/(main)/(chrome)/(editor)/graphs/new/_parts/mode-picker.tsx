"use client";

import {
  Badge,
  Button,
  Float,
  RadioGroup,
  RadioGroupCard,
  RadioGroupIndicator,
  RadioGroupText,
} from "@kanzo-tech/ui";
import { ArrowLeft, Code, Import, Wand2 } from "lucide-react";
import { lower, WORDS } from "@/lib/vocabulary";
import type { CreationMode } from "./graph-editor-store";

/** How the graph is made, asked once before the studio opens. */
export function ModePicker({ onSelect, onBack }: { onSelect: (mode: CreationMode) => void; onBack: () => void }) {
  return (
    <div className="relative flex flex-1 flex-col items-center justify-center gap-6 p-6">
      <Button className="absolute start-3 top-3" onClick={onBack} size="sm" variant="ghost">
        <ArrowLeft />
        Back
      </Button>
      <div className="flex flex-col items-center gap-1.5 text-center">
        <h1 className="font-heading font-semibold text-xl">New {lower(WORDS.graph)}</h1>
        <p className="text-muted-foreground text-sm">Write its {lower(WORDS.recipe)}, or import RDF you already have.</p>
      </div>

      <RadioGroup
        className="w-full max-w-[45rem]"
        columns={3}
        onValueChange={(d) => d.value && onSelect(d.value as CreationMode)}
      >
        <RadioGroupCard className="items-start" value="studio">
          <Code className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
          <div className="flex min-w-0 flex-col gap-0.5">
            <RadioGroupText>Studio</RadioGroupText>
            <span className="text-muted-foreground text-xs leading-snug">
              Write the mapping yourself, in the editor.
            </span>
          </div>
          <RadioGroupIndicator className="order-last mt-0.5 ms-auto" />
        </RadioGroupCard>

        <div className="relative">
          <RadioGroupCard className="h-full items-start" value="assistant">
            <Wand2 className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
            <div className="flex min-w-0 flex-col gap-0.5">
              <RadioGroupText>Assistant</RadioGroupText>
              <span className="text-muted-foreground text-xs leading-snug">
                Talk it through: it reads your files and asks what it needs.
              </span>
            </div>
            <RadioGroupIndicator className="order-last mt-0.5 ms-auto" />
          </RadioGroupCard>
          <Float className="-end-2 -top-2" placement="top-end">
            <Badge size="xs" variant="secondary">
              Beta
            </Badge>
          </Float>
        </div>

        <RadioGroupCard className="items-start" value="import">
          <Import className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
          <div className="flex min-w-0 flex-col gap-0.5">
            <RadioGroupText>Import RDF</RadioGroupText>
            <span className="text-muted-foreground text-xs leading-snug">
              Bring a graph you already have, in Turtle or N-Triples, as it is.
            </span>
          </div>
          <RadioGroupIndicator className="order-last mt-0.5 ms-auto" />
        </RadioGroupCard>
      </RadioGroup>
    </div>
  );
}
