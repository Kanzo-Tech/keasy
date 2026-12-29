"use client";

import { Suspense, useCallback, useState } from "react";
// eslint-disable-next-line no-restricted-imports -- suggested questions: a failure leaves no pills, and the chat works the same
import { useQuery } from "@tanstack/react-query";
import { MessageCircleIcon } from "lucide-react";
import { useClauses } from "@kanzo-tech/analytics";
import { useMosaic } from "@kanzo-tech/mosaic/react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@kanzo-tech/ui";
import { Chat, ChatSkeleton, useAgentChat, type ToolPart } from "@kanzo-tech/ai";
import { AnswerCard, askOffers, questionOf, type AskQueryInput, type AskQueryOutput, type AskShowOutput, type AskSpec } from "@kanzo-tech/ai/data";
import type { LanguageModel } from "ai";
import { describeProblem, ProblemView } from "@/components/problem-view";
import { ModelStatus } from "@/components/model-status";
import { useModel, useModelLoad, useWorkspaceModel } from "@/lib/ai";
import { coded } from "@/lib/errors";
import { useGraphAgent } from "@/lib/fossil/ask";
import { graphKey, useAttachedGraph } from "@/lib/fossil/graph";
import { useHandedQuestion } from "./ask-handoff";
import { ModelPicker, type PickedModel } from "@/components/model-picker";
import { useDashboardStore } from "./dashboard-store";
import { DockEmpty } from "./dock-empty";

/**
 * The Ask panel — `@kanzo-tech/ai/data`'s agent over the graph (`useGraphAgent`), one chat whatever
 * model answers: the browser's (Qwen, through the AI SDK's WebLLM provider) or the workspace's,
 * through keasy's relay. The same tools, the same steps, the same answer: the model looks values up,
 * writes its own queries over the graph's tables, and shows charts, each an `AnswerCard` — the
 * dashboard tile it is, which *Filter the page to these rows* narrows the page to, *Add to the
 * dashboard* adds to the Dashboard view's saved document, and *Open on the dashboard* then shows
 * there. Questions to start from are read off the schema (`askOffers`) and sent as words.
 */
export function AskPanel() {
  // The model picked in the composer: the one in this browser until the person picks the workspace's.
  const [picked, setPicked] = useState<PickedModel>("browser");
  const browser = useModel();
  const workspace = useWorkspaceModel();
  const remote = picked === "workspace" && workspace !== null;
  return (
    <Suspense fallback={<ChatSkeleton className="p-2" empty={<AskEmpty />} />}>
      {/* A chat per model: the agent is the chat's from its first render. */}
      <AskChat key={remote ? "workspace" : "browser"} model={remote ? workspace : browser} onPicked={setPicked} picked={picked} remote={remote} />
    </Suspense>
  );
}

interface Picking {
  picked: PickedModel;
  onPicked: (picked: PickedModel) => void;
}

/** The browser's model, by the name its build is listed under (`public/models/app-config.json`). */
const BROWSER_MODEL = "Qwen3-4B";

/** A count of rows in words: *1 row*, *12 rows*, and *1,000+ rows* past the engine's cap (`readSql` reads one more). */
const rowsOf = (count: number) => (count > CAP ? `${CAP.toLocaleString()}+ rows` : `${count.toLocaleString()} ${count === 1 ? "row" : "rows"}`);

/** As many rows as a statement reads in the page: `readSql`'s cap. */
const CAP = 1000;

/**
 * One statement the agent ran, opened from its step: the statement as it was written, then every row
 * it read — all of them, though the model read only the first few (the line under it says how many
 * it read) — in a frame that scrolls.
 */
function QueryStep(part: ToolPart) {
  const sql = (part.input as Partial<AskQueryInput> | undefined)?.sql;
  const output = part.state === "output-available" ? (part.output as AskQueryOutput) : undefined;
  const rows = output && "rows" in output ? output.rows : [];
  const columns = Object.keys(rows[0] ?? {});
  return (
    <div className="flex flex-col gap-2">
      {sql && <code className="block whitespace-pre-wrap break-words text-muted-foreground text-xs">{sql}</code>}
      {output && "refused" in output && <p className="text-destructive text-xs">{output.refused}</p>}
      {rows.length > 0 && (
        <div className="max-h-64 overflow-auto">
          <Table className="text-xs">
            <TableHeader>
              <TableRow>
                {columns.map((c) => (
                  <TableHead key={c}>{c}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row, i) => (
                <TableRow key={i}>
                  {columns.map((c) => (
                    <TableCell key={c}>{String(row[c])}</TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {output && "count" in output && <p className="text-muted-foreground text-xs">{rowsOf(output.count)}</p>}
    </div>
  );
}

/** A step's line: what its query looked for, as the model titled it; a lookup says what it looked up. */
function stepLabel(part: ToolPart) {
  const input = part.input as { title?: string; words?: string; reading?: string } | undefined;
  if (part.type === "tool-query") return input?.title ?? "Writing a query";
  if (part.type === "tool-find") return input?.words ? `Looked up «${input.words}»` : "Looking up a value";
  if (part.type === "tool-show") return input?.reading ? `Charted «${input.reading}»` : "Drawing a chart";
  if (part.type === "tool-select") return input?.title ? `Selected «${input.title}» in the graph` : "Selecting in the graph";
  return undefined;
}

function AskEmpty() {
  return <DockEmpty icon={<MessageCircleIcon />}>Ask about the graph: what it holds, and how things relate.</DockEmpty>;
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
 * The chat: Ask's agent on `model`. Its work is one line that folds itself once the answer begins
 * (`Chat`'s fold): while it works, the line says what it is looking for; done, *Ran 5 queries*, and
 * each query is a step titled by what it looked for, its SQL and rows a press away. The answer is one
 * stretch of words under it, streamed, with each chart where the words place it.
 */
function AskChat({ model, remote, picked, onPicked }: Picking & { model: LanguageModel; remote: boolean }) {
  const agent = useGraphAgent(model, remote);
  const chat = useAgentChat(agent);
  const { graph } = useAttachedGraph();
  // The download started when the graph opened (`usePreloadModel`); the badge says how it stands.
  const load = useModelLoad();
  const ready = remote || load.state === "ready";
  // The question the assistant handed over (`?q=`), asked once the model is ready.
  const { sendMessage } = chat;
  useHandedQuestion(useCallback((text: string) => void sendMessage({ text }), [sendMessage]), ready);
  const starters = useStarters();
  const adding = useAdding();

  return (
    // `data-model`: how the model stands, which a harness waits on before it asks.
    <div className="flex h-full min-h-0 flex-col" data-model={remote ? "remote" : load.state}>
      <Chat
        answers={["show"]}
        // What stopped the answer, by its code as `@kanzo-tech/ai/local` names it, and anything uncoded as
        // `llm/failed`, in keasy's words.
        chat={{ ...chat, error: chat.error === undefined ? undefined : coded(chat.error, "llm/failed") }}
        className="p-2"
        context={
          <>
            <ModelPicker
              browser={{ name: BROWSER_MODEL, description: "Fast answers and charts about what is in view." }}
              deeper="Thinks deeper: explains and relates across tables."
              onValue={onPicked}
              sends={(rows) => `your question, the tables with their commonest values, and up to ${rows} rows of each query`}
              value={picked}
            />
            <ModelStatus remote={remote ? "ask" : undefined} />
          </>
        }
        describe={describeProblem}
        empty={<AskEmpty />}
        label={stepLabel}
        // An offer is sent as its question, in words: the agent answers it as any other.
        message={(spec: AskSpec) => ({ text: questionOf(spec) })}
        // The offers are read off the schema, with no model: a failure is theirs, whatever the model's state.
        notice={starters.failure}
        proposing={starters.proposing}
        proposals={starters.proposals}
        tools={{
          query: (part) => <QueryStep {...part} />,
          show: (part, { stopped }) => {
            const output = part.state === "output-available" ? (part.output as AskShowOutput) : undefined;
            if (!output || "refused" in output) return null;
            return <AnswerCard answer={output} describe={describeProblem} graph={graph} stopped={stopped} {...(adding as object)} />;
          },
        }}
        translations={{
          placeholder: "Ask about your data…",
          worked: ({ query = 0 }) => (query === 0 ? "Looked the values up" : `Ran ${query} ${query === 1 ? "query" : "queries"}`),
        }}
      />
    </div>
  );
}
