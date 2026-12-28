"use client";

import { Suspense, useCallback, useState } from "react";
// eslint-disable-next-line no-restricted-imports -- suggested questions: a failure leaves no pills, and the chat works the same
import { useQuery } from "@tanstack/react-query";
import { MessageCircleIcon } from "lucide-react";
import { useClauses } from "@kanzo-tech/analytics";
import { useMosaic } from "@kanzo-tech/mosaic/react";
import { Badge, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Tooltip, TooltipContent, TooltipTrigger } from "@kanzo-tech/ui";
import { clauseLabel } from "@kanzo-tech/mosaic";
import { Chat, ChatSkeleton, useAgentChat, type ToolPart } from "@kanzo-tech/ai";
import { askEdit, askOffers } from "@kanzo-tech/ai/data";
import { askParts } from "@/components/ask-parts";
import { describeProblem, ProblemView } from "@/components/problem-view";
import { ModelStatus } from "@/components/model-status";
import { useExternalModel, useModelLoad, useWorkspaceModel } from "@/lib/ai";
import { coded } from "@/lib/errors";
import { useGraphAgent, useGraphAsk } from "@/lib/fossil/ask";
import { graphKey, useAttachedGraph } from "@/lib/fossil/graph";
import { useHandedQuestion } from "./ask-handoff";
import { Backing, DeeperNotice, DeeperToggle } from "./ask-mode";
import { useDashboardStore } from "./dashboard-store";
import { DockEmpty } from "./dock-empty";

/**
 * The Ask panel — `@kanzo-tech/ai/data` over the graph (`useGraphAsk`, which the assistant's chat
 * reads its preview through too): graphar's `Graph` and what it holds, each question one run of the `ask` Task on the page's engine under
 * the page's one selection (`useAskChat`), questions read off its schema as the pills (`askOffers`), and each
 * answer an `AnswerCard` — the dashboard tile it is, which *Filter the page to these rows* narrows the
 * page to (when it filters at all), *Add to the dashboard* adds to the Dashboard view's saved
 * document, and *Open on the dashboard* then shows there — with `AskChips` under it, each part of
 * what the answer was read as, open to its checked alternatives and asked again with no model.
 * Nothing here writes SQL, and neither does the model: it fills a spec, and the graph's `match` reads it.
 */
export function AskPanel() {
  // *Deeper*: off, Ask answers in this browser; on, the workspace's agent does, when there is one.
  const [deeper, setDeeper] = useState(false);
  return (
    <Suspense fallback={<ChatSkeleton className="p-2" empty={<AskEmpty />} />}>
      <Asked deeper={deeper} onDeeper={setDeeper} />
    </Suspense>
  );
}

function Asked({ deeper, onDeeper }: { deeper: boolean; onDeeper: (deeper: boolean) => void }) {
  const model = useWorkspaceModel();
  return deeper && model ? (
    <DeeperChat deeper={deeper} model={model} onDeeper={onDeeper} />
  ) : (
    <AskChat deeper={deeper} onDeeper={onDeeper} />
  );
}

/** One statement the agent ran, as it wrote it, and the first rows it read back. */
function QueryStep(part: ToolPart) {
  const sql = (part.input as { sql?: string } | undefined)?.sql;
  const output = part.state === "output-available" ? (part.output as { rows?: Record<string, unknown>[]; count?: number; refused?: string }) : undefined;
  const rows = output?.rows ?? [];
  const columns = Object.keys(rows[0] ?? {});
  return (
    <div className="flex flex-col gap-2">
      {sql && <code className="block whitespace-pre-wrap break-words text-muted-foreground text-xs">{sql}</code>}
      {output?.refused && <p className="text-destructive text-xs">{output.refused}</p>}
      {rows.length > 0 && (
        <Table className="text-xs">
          <TableHeader>
            <TableRow>
              {columns.map((c) => (
                <TableHead key={c}>{c}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.slice(0, 5).map((row, i) => (
              <TableRow key={i}>
                {columns.map((c) => (
                  <TableCell key={c}>{String(row[c])}</TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {output?.count !== undefined && <p className="text-muted-foreground text-xs">{output.count} rows</p>}
    </div>
  );
}

/**
 * *Deeper* on: Ask's agent (`askAgent`) on the workspace's model, in the same chat — each statement
 * it writes in its frame with the rows it read, and under each answer the figures no query read.
 */
function DeeperChat({ deeper, onDeeper, model }: { deeper: boolean; onDeeper: (deeper: boolean) => void; model: Parameters<typeof useGraphAgent>[0] }) {
  const agent = useGraphAgent(model);
  const chat = useAgentChat(agent);
  const external = useExternalModel();
  return (
    <div className="flex h-full min-h-0 flex-col" data-deeper="">
      <Chat
        after={(message, messages) => <Backing message={message} messages={messages} />}
        chat={{ ...chat, error: chat.error === undefined ? undefined : coded(chat.error, "llm/failed") }}
        className="p-2"
        context={
          <>
            <DeeperToggle deeper={deeper} onDeeper={onDeeper} />
            {external && (
              <Badge pill variant="outline">
                {external.model}
              </Badge>
            )}
          </>
        }
        describe={describeProblem}
        empty={<DockEmpty icon={<MessageCircleIcon />}>Ask for an explanation or a relation across the graph.</DockEmpty>}
        notice={<DeeperNotice />}
        proposals={[]}
        tools={{ query: (part) => <QueryStep {...part} /> }}
        translations={{ placeholder: "Ask why, or how things relate…" }}
      />
    </div>
  );
}

function AskEmpty() {
  return <DockEmpty icon={<MessageCircleIcon />}>Ask about the graph. Every answer is a tile over what is in view.</DockEmpty>;
}

/**
 * Questions to start from, cached per graph and per filter: a filter changed is a different question
 * to ask. Read off the graph's schema with no model (`askOffers`), each checked before it is shown, so
 * every pill is one the chat answers, and they are there before the model is. A failure is drawn in
 * their place, with a retry, and the chat works the same.
 */
function useStarters() {
  const { name: catalog, graph, engine } = useAttachedGraph();
  const { selection } = useMosaic();
  // Re-rendered on every clause, so the key below is the filter as it is now.
  useClauses(selection);
  const starters = useQuery({
    queryKey: [...graphKey(catalog), "starters", String(selection.predicate(null) ?? "")],
    queryFn: () => askOffers({ graph, engine, selection }),
    staleTime: Infinity,
    retry: false,
  });
  return {
    proposing: starters.fetchStatus === "fetching",
    proposals: starters.isError ? [] : (starters.data ?? []),
    failure: starters.isError && (
      <ProblemView className="w-full" error={starters.error} onRetry={() => void starters.refetch()} uncoded="llm/failed" />
    ),
  };
}

/**
 * *Add to the dashboard*, for whoever may edit it: the page's saved document, which the card reads
 * whether the tile is there off, the write of the next one, which the card waits on and whose
 * failure it draws, and *Open on the dashboard* once it is there. Nothing while the document has not
 * been read, or for a reader who may not change it.
 */
function useAdding() {
  const store = useDashboardStore();
  if (store.status !== "ready" || !store.edit) return {};
  return { dashboards: store.current, onAdd: store.edit.add, onOpen: store.edit.open };
}

/**
 * What the next question is asked over, in the composer: *Filtered* while the page holds a filter,
 * and nothing while it does not — every question then reads the whole graph. Its tooltip says what
 * that means for the question, naming the filter as its chips do. Not how many: that is the page's
 * one count, the filter bar's readout.
 */
function SubsetPill() {
  const { selection } = useMosaic();
  const clauses = useClauses(selection);
  if (clauses.length === 0) return null;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge pill tabIndex={0} variant="outline">
          Filtered
        </Badge>
      </TooltipTrigger>
      <TooltipContent>
        Your next question has a filter applied: it reads only what {clauses.map(clauseLabel).join("; ")} keeps, not the
        whole graph. Each answer above says the filter it was asked with, which may differ.
      </TooltipContent>
    </Tooltip>
  );
}

function AskChat({ deeper, onDeeper }: { deeper: boolean; onDeeper: (deeper: boolean) => void }) {
  const { chat, over } = useGraphAsk();
  // The download started when the graph opened (`usePreloadModel`); the badge says how it stands.
  const load = useModelLoad();
  // The question the assistant handed over (`?q=`), asked once the model is ready.
  const { sendMessage } = chat;
  useHandedQuestion(useCallback((text: string) => void sendMessage({ text }), [sendMessage]), load.state === "ready");
  const starters = useStarters();
  const adding = useAdding();

  return (
    // `data-model`: how the model's load stands, which a harness waits on before it asks.
    <div className="flex h-full min-h-0 flex-col" data-model={load.state}>
      <Chat
        // What stopped the answer, by its code as `@kanzo-tech/llm` names it, and anything uncoded as
        // `llm/failed`, in keasy's words.
        chat={{ ...chat, error: chat.error === undefined ? undefined : coded(chat.error, "llm/failed") }}
        describe={describeProblem}
        className="p-2"
        // Each answer the dashboard tile it is, with its chips; a decision Ask needs, as a question.
        data={askParts({ over, send: (message) => void sendMessage(message), adding })}
        context={
          <>
            <DeeperToggle deeper={deeper} onDeeper={onDeeper} />
            <ModelStatus />
            <SubsetPill />
          </>
        }
        empty={<AskEmpty />}
        // An offer is sent as Ask's spec, as it is: a starter is not re-asked of the model.
        message={askEdit}
        // The offers are read off the schema, with no model: a failure is theirs, whatever the model's state.
        notice={deeper ? <DeeperNotice /> : starters.failure}
        proposing={!deeper && starters.proposing}
        proposals={deeper ? [] : starters.proposals}
        translations={{ placeholder: "Ask in English about your data…" }}
      />
    </div>
  );
}
