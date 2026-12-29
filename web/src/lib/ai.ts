"use client";

import { useMemo } from "react";
import type { LanguageModel } from "ai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { apiError } from "@keasy/api";
import { Problem } from "@kanzo-tech/shared";
import { $api, type Schemas } from "@/lib/api/client";
import { settled } from "@/lib/api/settled";
import { deadlineFetch } from "@/lib/deadline";
import { API } from "@/lib/routes";
import { type Json, type JsonObject, mendedCompletion, refusesSchema, schemaRequests } from "@/lib/strict-schema";

/**
 * The model keasy asks: the one an admin connected (`/v1/ai/model`), every call through the server's
 * relay (`/v1/ai/chat/completions`), which holds the key and names the model. A workspace with none
 * has no model, and the screens that ask one say so. There is no model in the page: Ángel chose
 * connected models only, local (Ollama and the like) or a provider's, on 2026-12-29. What would
 * reverse it is a model in the page that answers the Assistant and Ask as well as a connected one.
 *
 * An end-to-end test answers the relay's URL with `@kanzo-tech/testing`'s double; nothing here knows.
 */

/** The workspace's external model, as every member reads it. */
export type ExternalModel = Schemas["AiModelView"];

/** Which model the workspace runs on, read once a minute at most: an admin changes it rarely. */
const STALE_MS = 60_000;

/**
 * The workspace's external model, or `null` when it has none.
 * Suspends while it is read; a failure throws to the screen's boundary.
 */
export function useExternalModel(): ExternalModel | null {
  const { external } = settled($api.useSuspenseQuery("get", "/v1/ai/model", undefined, { staleTime: STALE_MS }));
  return external ?? null;
}

/** Nothing came back from the relay within `ms`: before the answer began, or between two chunks of it. */
function relaySilent(ms: number): Problem {
  return new Problem("server/silent", `Nothing came back for ${ms / 1000} s.`, { after: ms }, { title: "The server did not answer in time" });
}

/** What a mended answer cannot carry over: its length and encoding are the original's. */
const STALE_HEADERS = ["content-length", "content-encoding"];

/**
 * The relay's `fetch`: bounded like every API call, and a refusal thrown as the server's own
 * `Problem` (`ai/refused`, `ai/silent`…) rather than read as the provider's error format, which it is
 * not. An answer with a JSON schema is asked for loose, the schema a guide Ask checks the answer
 * against; a provider that refuses that (Claude takes only strict) is asked once more in strict mode,
 * its optional fields nullable, and the answer comes back with those `null`s dropped
 * (`strict-schema.ts`).
 */
const relayFetch: typeof fetch = async (input, init) => {
  const call = (body: JsonObject | undefined) =>
    deadlineFetch(relaySilent)(input, body === undefined ? init : { ...init, body: JSON.stringify(body) });
  const requests = typeof init?.body === "string" ? schemaRequests(JSON.parse(init.body) as JsonObject) : undefined;
  let strict = false;
  let response = await call(requests?.loose);
  if (!response.ok && requests?.strict) {
    const problem = (await response.clone().json().catch(() => null)) as Json;
    if (refusesSchema(problem)) {
      strict = true;
      response = await call(requests.strict);
    }
  }
  if (!response.ok) throw await apiError(response);
  if (!strict) return response;
  const mended = mendedCompletion((await response.json()) as Json);
  const headers = new Headers(response.headers);
  for (const header of STALE_HEADERS) headers.delete(header);
  return new Response(JSON.stringify(mended), { status: response.status, statusText: response.statusText, headers });
};

/**
 * `model` through the relay, as an OpenAI-compatible provider: the name is the page's to show, the
 * server answers with the workspace's whatever it says. The URL is absolute: the provider builds it
 * with `new URL`.
 */
function relayModel(model: string): LanguageModel {
  const relay = createOpenAICompatible({
    name: "keasy",
    baseURL: new URL(`${API}/v1/ai`, window.location.origin).href,
    fetch: relayFetch,
    includeUsage: true,
    supportsStructuredOutputs: true,
  });
  return relay.chatModel(model);
}

/** The workspace's model through the relay, or `null` while the workspace has none. */
export function useModel(): LanguageModel | null {
  const name = useExternalModel()?.model;
  return useMemo(() => (name && typeof window !== "undefined" ? relayModel(name) : null), [name]);
}
