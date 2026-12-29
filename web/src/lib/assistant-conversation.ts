"use client";

import { useCallback, useState } from "react";
// eslint-disable-next-line no-restricted-imports -- a failed read is the hook's `problem`, which New graph says in place of the screen
import { useQuery } from "@tanstack/react-query";
import type { UIMessage } from "ai";
import type { KeptChatOptions } from "@kanzo-tech/ai";
import { $api, http, type Schemas } from "@/lib/api/client";
import { queryClient } from "@/lib/api/query-client";

/**
 * The Assistant's conversation, kept as the AI SDK keeps a chat — its `UIMessage[]` under a chat id
 * the client makes, read once and saved whole after each reply (`@kanzo-tech/ai`'s kept chat) — in
 * keasy's `conversations` table (`PUT /v1/conversations/{id}`), and named by the graph built from it
 * (`Graph.conversation`), whose record it then is: opened, it reads as it was, and is not saved over.
 *
 * **Structure only, never the person's data.** The agent is never given a row — its context is the
 * program, the shape documents and the column names — so nothing it wrote can quote one; and
 * {@link keptPart} keeps each part by what it may hold and nothing else: what was typed, the files
 * picked by the lines that read them, each program written and fossil's answer, and the change.
 */

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const str = (value: unknown): value is string => typeof value === "string";
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(str);

/** A position, as LSP writes one. */
const position = (value: unknown): value is { line: number; character: number } => isObject(value) && typeof value.line === "number" && typeof value.character === "number";
/** fossil's diagnostics, as a `write` step answers them. */
const diagnostics = (value: unknown): value is Json[] =>
  Array.isArray(value) && value.every((d) => isObject(d) && str(d.message) && str(d.code) && str(d.uri) && isObject(d.range) && position(d.range.start) && position(d.range.end));
/** A diagnostic as it is kept: where, what, under which code, and fossil's help. */
const keptDiagnostic = (d: Json) => {
  const range = d.range as { start: { line: number; character: number }; end: { line: number; character: number } };
  return {
    uri: d.uri,
    range: { start: { line: range.start.line, character: range.start.character }, end: { line: range.end.line, character: range.end.character } },
    severity: 1,
    code: d.code,
    message: d.message,
    ...(str(d.title) ? { title: d.title } : {}),
    ...(str(d.help) ? { help: d.help } : {}),
  };
};

/** A part as it is kept, or `undefined` when it is not: a part this does not name is dropped. */
export function keptPart(part: UIMessage["parts"][number]): UIMessage["parts"][number] | undefined {
  const p = part as Json;
  if (p.type === "text") return str(p.text) ? { type: "text", text: p.text } : undefined;
  if (p.type === "data-files") return isObject(p.data) && strings(p.data.lines) ? { type: "data-files", data: { lines: p.data.lines } } : undefined;
  if (p.type === "data-refused")
    return isObject(p.data) && typeof p.data.errors === "number" && typeof p.data.kept === "boolean" ? { type: "data-refused", data: { errors: p.data.errors, kept: p.data.kept } } : undefined;
  if (p.type === "data-change")
    return isObject(p.data) && str(p.data.original) && str(p.data.text) ? { type: "data-change", data: { original: p.data.original, text: p.data.text } } : undefined;
  if (p.type === "tool-write" && str(p.toolCallId) && str(p.state)) {
    const input = isObject(p.input) && str(p.input.program) ? { program: p.input.program } : undefined;
    const output = isObject(p.output) ? (p.output.ok === true ? { ok: true } : diagnostics(p.output.errors) ? { errors: p.output.errors.map(keptDiagnostic) } : undefined) : undefined;
    if (p.state === "output-available" && input && output) return { type: "tool-write", toolCallId: p.toolCallId, state: "output-available", input, output } as UIMessage["parts"][number];
    if (p.state === "output-error" && input && str(p.errorText)) return { type: "tool-write", toolCallId: p.toolCallId, state: "output-error", input, errorText: p.errorText } as UIMessage["parts"][number];
  }
  return undefined;
}

/** The conversation's read, under the API's own key. */
export const conversationQuery = (id: string) => $api.queryOptions("get", "/v1/conversations/{id}", { params: { path: { id } } });

/**
 * Nothing is kept under the id: a chat never saved, or one that is gone — deleted, or its workspace
 * seeded again. Loading, it is a new chat; opened by `?conversation=`, New graph says it is gone.
 */
export const notFound = (error: unknown) => (error as { code?: unknown } | null)?.code === "conversation/not-found";

export interface AssistantConversation {
  /** The conversation's id, the client's own: what the next save writes, and what a graph built names. */
  id: string;
  /** Why the conversation `?conversation=` names could not be read. */
  problem: unknown;
  /** Still reading whether it exists. */
  pending: boolean;
  /** The kept chat's store, for `useTransportChat`. */
  kept: KeptChatOptions<UIMessage>;
  /** Starts a new conversation under a new id, as Zed's New Thread does; the one before stays kept. */
  restart: () => void;
  /** The screen opened on a conversation kept before, to go on with: not a new graph's opening. */
  resumed: boolean;
}

/** The kept chat's store for the conversation `id`. */
function keptAt(id: string): KeptChatOptions<UIMessage> {
  return {
    id,
    load: async (at, { signal }) => {
      try {
        const { data } = await http.GET("/v1/conversations/{id}", { params: { path: { id: at } }, signal });
        return data!.messages;
      } catch (error) {
        if (notFound(error)) return [];
        throw error;
      }
    },
    save: async (at, messages) => {
      const body = { messages: messages as unknown as Schemas["SaveMessagesRequest"]["messages"] };
      const { data } = await http.PUT("/v1/conversations/{id}", { params: { path: { id: at } }, body });
      queryClient.setQueryData(conversationQuery(at).queryKey, data);
    },
    keep: (part) => keptPart(part),
  };
}

/**
 * The conversation `opened`, or a new one: where the Assistant's chat resumes from and saves to.
 * Reading, validating and saving one at a time are the kept chat's; what is keasy's is the store and
 * the gate.
 */
export function useAssistantConversation(opened?: string | null): AssistantConversation {
  const source = useQuery({ ...conversationQuery(opened ?? ""), enabled: !!opened, staleTime: Infinity, retry: false });
  const [kept, setKept] = useState(() => keptAt(opened || crypto.randomUUID()));
  const restart = useCallback(() => setKept(keptAt(crypto.randomUUID())), []);
  const reading = !!opened && kept.id === opened;
  return { id: kept.id, problem: reading ? (source.error ?? undefined) : undefined, pending: reading && source.isPending, kept, restart, resumed: !!opened };
}
