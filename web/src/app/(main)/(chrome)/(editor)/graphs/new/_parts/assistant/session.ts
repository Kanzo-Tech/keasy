"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Format } from "@fossil-lang/types";
import type {
  AssistantConversation,
  AssistantMessage,
} from "@/lib/assistant-conversation";
import type { StorageConnection } from "@/lib/connections";
import { toastError } from "@/lib/errors";
import type { BuildProgress } from "@/lib/fossil/build";
import {
  type Conversation,
  converse,
  messagesOf,
  type Replies,
  type Restored,
} from "./conversation";
import { type Assistant, useAssistant } from "./use-assistant";

/** The Assistant beside the editor, as the screen holds it: what it read and wrote, and its thread. */
export interface AssistantSession {
  assistant: Assistant;
  replies: Replies;
  conversation: Conversation;
  /** The first message: the files picked and what they are about. */
  send: (about: string) => void;
  /** The person's pick of a decision's option. */
  choose: (decision: string, option: string) => void;
  /** Save the transcript now, as it stands: the id it was saved under, which a graph built from it names. */
  keep: () => Promise<string>;
}

/**
 * The conversation `kept`, from `seed`, over `useAssistant`: what the person replied, the turns that
 * follow, and the transcript saved after each reply — but not while the files are read or the model
 * is drafted from them, when the turns after them are not said yet and a save would drop them. A
 * conversation a graph was built from takes no reply: it stays as it was built. `build` is the
 * screen's, of the program in the editor, which the plan's card says.
 */
export function useAssistantSession({
  connections,
  formats,
  kept,
  seed,
  build,
}: {
  connections: readonly StorageConnection[];
  formats: readonly Format[];
  kept: AssistantConversation;
  /** Where the conversation stood when it was opened; read once. */
  seed: Restored;
  build: BuildProgress | null;
}): AssistantSession {
  const [replies, setReplies] = useState<Replies>(seed.replies);
  // Saving starts with the person's first reply here: a conversation opened and only read is not
  // saved again.
  const [replied, setReplied] = useState(false);
  const assistant = useAssistant({
    connections,
    formats,
    about: replies.about,
    seed,
  });
  const conversation = converse(
    { ...assistant, program: assistant.mapped, build },
    replies,
  );

  const messages = messagesOf(conversation.turns, {
    files: assistant.files,
    program: assistant.mapped,
  });
  const transcript = JSON.stringify(messages);
  const settling =
    conversation.waiting === "reading" ||
    (replies.about !== undefined && assistant.decisions === null);
  const last = useRef<string | null>(null);
  const { save } = kept;
  useEffect(() => {
    if (!replied || settling || transcript === last.current) return;
    last.current = transcript;
    save(JSON.parse(transcript) as AssistantMessage[]).catch((error: unknown) =>
      toastError(error, "The conversation could not be saved"),
    );
  }, [replied, settling, transcript, save]);

  const keep = useCallback(() => {
    last.current = transcript;
    return save(JSON.parse(transcript) as AssistantMessage[]);
  }, [save, transcript]);

  const { choose: chooseOption } = assistant;
  return {
    assistant,
    replies,
    conversation,
    send: (about) => {
      if (kept.built) return;
      setReplied(true);
      setReplies({ about });
    },
    choose: (decision, option) => {
      if (kept.built) return;
      setReplied(true);
      chooseOption(decision, option);
    },
    keep,
  };
}
