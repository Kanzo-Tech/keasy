"use client";

import { Link } from "@kanzo-tech/navigation/next";
import { CloudIcon, MonitorSmartphoneIcon, TriangleAlertIcon } from "lucide-react";
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
  Button,
  SegmentGroup,
  SegmentGroupIndicator,
  SegmentGroupItem,
  SegmentGroupItemText,
} from "@kanzo-tech/ui";
import { useExternalModel } from "@/lib/ai";
import { useSession } from "@kanzo-tech/auth";

/** Who decides Ask's steps: the loop, on the model in the page, or the model, on the workspace's. */
export type AskMode = "search" | "agent";

/**
 * The two ways Ask answers, side by side in the composer: *Search* on the model in this browser, and
 * *Agent* on the workspace's external model. Both are the same loop over the same tools; only the
 * model and who picks the next step change, so this is a choice of where the question goes, and it
 * says so.
 */
export function AskModePicker({ mode, onMode }: { mode: AskMode; onMode: (mode: AskMode) => void }) {
  return (
    <SegmentGroup
      aria-label="How Ask answers"
      onValueChange={(d) => d.value && onMode(d.value as AskMode)}
      value={mode}
    >
      <SegmentGroupIndicator />
      <SegmentGroupItem value="search">
        <MonitorSmartphoneIcon aria-hidden className="size-4" />
        <SegmentGroupItemText>Search</SegmentGroupItemText>
      </SegmentGroupItem>
      <SegmentGroupItem value="agent">
        <CloudIcon aria-hidden className="size-4" />
        <SegmentGroupItemText>Agent</SegmentGroupItemText>
      </SegmentGroupItem>
    </SegmentGroup>
  );
}

/**
 * What choosing *Agent* means, above the composer: where the question goes, what goes with it, and
 * who sends it — or, while the workspace has no external model, where an admin sets one. The question
 * being written stays in the composer either way.
 */
export function AgentNotice() {
  const external = useExternalModel();
  const admin = useSession().can("admin");
  if (!external)
    return (
      <Alert variant="warning">
        <TriangleAlertIcon />
        <AlertTitle>The Agent has no model yet</AlertTitle>
        <AlertDescription>
          {admin
            ? "Set the workspace's model in Settings. Your question stays here."
            : "An admin sets the workspace's model in Settings. Your question stays here."}
        </AlertDescription>
        {admin && (
          <AlertAction>
            <Button asChild size="sm" variant="outline">
              <Link href="/settings/ai">Open Settings</Link>
            </Button>
          </AlertAction>
        )}
      </Alert>
    );
  return (
    <Alert variant="warning">
      <CloudIcon />
      <AlertTitle>This leaves your browser</AlertTitle>
      <AlertDescription>
        <p>
          Your question, the graph&apos;s tables with their commonest values, and up to 20 rows of each query go to{" "}
          <strong>{new URL(external.base_url).host}</strong> ({external.model}), through keasy&apos;s server.
        </p>
      </AlertDescription>
    </Alert>
  );
}
