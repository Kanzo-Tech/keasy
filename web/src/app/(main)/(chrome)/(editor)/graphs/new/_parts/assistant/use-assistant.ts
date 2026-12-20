"use client";

/**
 * The one adaptor between what keasy can read and what the assistant's turns draw (`model.ts`).
 * The turns compute nothing; everything they show is answered here.
 *
 * What it answers, from real data: the tree, from the connections' listings (`useSources`, the
 * studio's); once the first message is sent, one thing per file with its count and columns, from
 * fossil's profile of the picked files, read once over all of them (`tasks/profile.ts`); and then the
 * steps of docs/design/assistant.md, in order, none of them a model's: the model fossil infers from
 * the profile (`infer`) — the relations, and its ambiguities as decisions, each open one at the option
 * it stands at meanwhile; then the program fossil writes of it (`write`) and checks — which **Open in
 * the editor** opens, and the preview and the build run — and, over the preview's graph, the question
 * chips (`useOffers`). No model is asked here: a question is the preview's Ask's to answer. A step
 * that fails is in `failures`, with its retry.
 *
 * A conversation kept is started again from its `seed`: the files picked, the person's choices and
 * the program last written — everything else is read and asked again, from the files.
 */

import { useCallback, useMemo, useState } from "react";
// eslint-disable-next-line no-restricted-imports -- one listing per opened folder, the profile of the picked files and each Task's answer; each failure is shown in its place, beside the rest
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { Ambiguity, Format, Model } from "@fossil-lang/types";
import { infer, inputs, profile } from "@fossil-lang/wasm";
import { engine } from "@kanzo-tech/mosaic/engine";
import type { FileReference } from "@/lib/assistant-conversation";
import type { StorageConnection } from "@/lib/connections";
import { ClientError } from "@/lib/errors";
import { host } from "@/lib/fossil/host";
import { childrenOf, connectionNode, type SourceBranch, type SourceFile, type SourceNode } from "../sources";
import { listChildren } from "../use-sources";
import { type AssistantData, type DecisionItem, type QuestionOffer, type TaskFailure, type Thing } from "./model";
import type { AttachedGraph } from "@/lib/fossil/graph";
import { fossilCheck, writeProgram } from "./tasks/mapping";
import { scriptOnly, type Program } from "@/lib/fossil/program";
import { assumedOf, decisionOf, relationsOf } from "./tasks/model";
import { type Profiled, profiledOf, thingName } from "./tasks/profile";
import { offersOf } from "./tasks/requirements";

/** The rows the profile keeps of each file: enough for one row of each relation to be found across files. */
const SHOWN = 50;

/** No kept file resolved yet. */
const NONE_KEPT: ReadonlyMap<string, SourceFile | null> = new Map();

/** A file's id in the tree, `<connection>:<path>` (`childrenOf`'s), and the location it names. */
const fileId = ({ connection, path }: FileReference) => `${connection}:${path}`;
const locationOf = (id: string): FileReference => {
  const at = id.indexOf(":");
  return { connection: id.slice(0, at), path: id.slice(at + 1) };
};

/** The connections the assistant reads: the sink is written to, not read from. */
const readable = (c: StorageConnection) => c.direction !== "sink";

/**
 * A kept file as the tree writes it (`childrenOf`, down the folders it is in), without listing them:
 * `null` when its connection is gone or no reader takes it.
 */
async function keptFile(
  file: FileReference,
  connections: readonly StorageConnection[],
  formats: readonly Format[],
  signal: AbortSignal,
): Promise<SourceFile | null> {
  const connection = connections.find((c) => c.name === file.connection && readable(c));
  if (!connection) return null;
  const listing = [{ path: file.path, size: 0 }];
  // One path listed: each level holds the one folder it goes down, or the file.
  for (let level: SourceNode[] = [connectionNode(connection)]; level[0]; ) {
    const node = level[0];
    if (node.kind === "file") return node;
    level = await childrenOf(node, listing, formats, { signal });
  }
  return null;
}

/** The picked file a source's reference names, by its id; the reference itself when none does. */
const fileOf = (picked: readonly SourceFile[], key: string) => picked.find((f) => f.line.includes(`"${key}"`))?.id ?? key;

/** One thing per file read, with its count and what it holds: what the profile says before any model. */
function thingsOf(profiled: Profiled, picked: readonly SourceFile[]): Thing[] {
  return profiled.sources.map((s) => ({
    id: fileOf(picked, s.key),
    name: thingName(s.file),
    count: s.rows,
    holds: s.columns.map((c) => c.name),
  }));
}

/**
 * The ambiguities `infer` took a default for, each as the chat asks it, with the default it is
 * assumed at when it has a safe one, and the person's pick over it.
 */
function decisionItems(ambiguities: readonly Ambiguity[], model: Model, profiled: Profiled, chosen: Readonly<Record<string, string>>): DecisionItem[] {
  return ambiguities.map((ambiguity) => ({
    decision: decisionOf(ambiguity, model, profiled),
    assumed: assumedOf(ambiguity),
    chosen: chosen[ambiguity.id] ?? null,
  }));
}

/** Where a kept conversation stood: what the hook starts from instead of nothing. */
export interface Seed {
  files: readonly FileReference[];
  /** The person's choices, by decision. */
  chosen: Readonly<Record<string, string>>;
  /** The program last written, run until the mapping writes it again. */
  program: Program | null;
}

/** What `useAssistant` answers: everything the conversation reads but the question chips, which are the preview's (`useOffers`). */
export interface Assistant extends Omit<AssistantData, "offers"> {
  /** Pick `files`, or drop them: what a pill's menu does. */
  pick: (files: readonly SourceFile[], on: boolean) => void;
  /** Drops picked files by id: a card's cross. */
  drop: (ids: readonly string[]) => void;
  /** The person's pick of a decision's option. */
  choose: (decision: string, option: string) => void;
  /** The picked files as the program's binding lines: what Open in the editor opens the editor with. */
  program: Program;
  /** The picked files as locations: what the conversation keeps of them. */
  files: FileReference[];
  /**
   * The program the mapping wrote — the last one while it writes the next — or `null` until there
   * is one: what the preview runs and the build builds.
   */
  mapped: Program | null;
  /** The mapping is writing the program again: a decision changed. */
  writing: boolean;
}

export function useAssistant({
  connections,
  formats,
  about,
  seed,
}: {
  connections: readonly StorageConnection[];
  formats: readonly Format[];
  /** *What is it about?*: `undefined` until answered, `""` when skipped. */
  about: string | undefined;
  /** A kept conversation to start from. */
  seed?: Seed;
}): Assistant {
  // The sink is written to, not read from.
  const readableConnections = useMemo(() => connections.filter(readable), [connections]);
  const list = useCallback((node: SourceBranch) => listChildren(node, formats), [formats]);
  // The files picked, by id: the file itself once a menu has listed it, `null` for a kept one, which
  // `keptFiles` resolves without listing the folders it is in.
  const [chosenFiles, setChosenFiles] = useState<ReadonlyMap<string, SourceFile | null>>(
    () => new Map(seed?.files.map((f) => [fileId(f), null] as const)),
  );
  const selected = useMemo(() => new Set(chosenFiles.keys()), [chosenFiles]);
  const pick = useCallback(
    (files: readonly SourceFile[], on: boolean) =>
      setChosenFiles((prev) => {
        const next = new Map(prev);
        for (const f of files) {
          if (on) next.set(f.id, f);
          else next.delete(f.id);
        }
        return next;
      }),
    [],
  );
  const drop = useCallback(
    (ids: readonly string[]) => setChosenFiles((prev) => new Map([...prev].filter(([id]) => !ids.includes(id)))),
    [],
  );
  const [chosen, setChosen] = useState<Record<string, string>>(() => ({ ...seed?.chosen }));
  // The kept files, read without opening the folders they are in; and the kept program.
  const [kept] = useState(() => seed?.files ?? []);
  // Each kept file's line names it by fossil's binding, which waits for fossil's module.
  const keptRead = useQuery({
    queryKey: ["assistant", "kept", kept, connections, formats],
    queryFn: async ({ signal }) =>
      new Map(await Promise.all(kept.map(async (f) => [fileId(f), await keptFile(f, connections, formats, signal)] as const))),
    staleTime: Infinity,
    retry: false,
  });
  const keptFiles = keptRead.data ?? NONE_KEPT;
  const [keptProgram] = useState(() => seed?.program ?? null);

  const every = [...chosenFiles].flatMap(([id, file]) => file ?? keptFiles.get(id) ?? []);
  // A vocabulary is not data: it is not profiled, and the things are the data's.
  const picked = every.filter((f) => !f.vocabulary);
  const vocabularies = new Set(every.filter((f) => f.vocabulary).map((f) => f.id));
  // A kept file no connection reads any more is said, never dropped.
  const unreachable = [...chosenFiles].filter(([id, file]) => file === null && keptFiles.get(id) === null).map(([id]) => id);
  const lines = picked.map((f) => f.line).sort();
  // The files are read together, once: the inclusions between two of them are part of the answer.
  const read = useQuery({
    queryKey: ["assistant", "profile", lines],
    queryFn: async ({ signal }) => {
      const sources = await inputs(lines.join("\n"), { host, signal });
      // Each source as its line writes it: what `profile` binds and reads, as a program at the root would.
      const refs = sources.flatMap((i) => (i.format === undefined ? [] : [{ format: i.format, reference: i.key, ...(i.option === undefined ? {} : { option: i.option }) }]));
      const described = await profile(refs, {
        host,
        engine: await engine({ signal }),
        options: { shown: SHOWN },
        signal,
      });
      return { profiled: profiledOf(described.profile, sources), undescribed: described.undescribed, profile: described.profile };
    },
    // Nothing is read until the first message is sent: picking files is not asking.
    enabled: picked.length > 0 && about !== undefined,
    retry: false,
    staleTime: Infinity,
  });
  const profiled = read.data?.profiled ?? null;
  const problems: { id: string; problem: unknown }[] = [
    ...unreachable.map((id) => ({
      id,
      problem: new ClientError("web/unknown", "A file this conversation read cannot be read", `${id} is not on a connection this workspace reads.`),
    })),
    ...(keptRead.error ? [{ id: "kept", problem: keptRead.error }] : []),
    ...(read.error
      ? [{ id: "profile", problem: read.error }]
      : (read.data?.undescribed ?? []).map(({ source, problem }) => ({ id: fileOf(picked, source.key), problem }))),
  ];

  // ── model: fossil's, from the profile, each ambiguity at the person's pick or the option it stands at ──
  const inferred = useQuery({
    queryKey: ["assistant", "model", lines, chosen],
    queryFn: ({ signal }) => infer(read.data!.profile, { choices: chosen, signal }),
    enabled: read.data !== undefined && read.data.profiled.sources.length > 0,
    retry: false,
    staleTime: Infinity,
    // A decision changed is a model inferred again: the last one stays on screen meanwhile.
    placeholderData: keepPreviousData,
  });
  const model = profiled ? (inferred.data?.model ?? null) : null;
  const decisions = useMemo(
    () => (inferred.data && profiled ? decisionItems(inferred.data.ambiguities, inferred.data.model, profiled, chosen) : null),
    [inferred.data, profiled, chosen],
  );
  const relations = useMemo(() => (model && profiled ? relationsOf(model, profiled) : null), [model, profiled]);
  const modelKey = model ? JSON.stringify(model) : null;

  // ── mapping: the program fossil writes of the model, as soon as there is one ──
  const mapped = useQuery({
    queryKey: ["assistant", "mapping", modelKey],
    queryFn: async ({ signal }) => {
      const check = fossilCheck({ host, engine: await engine({ signal }) });
      try {
        return await writeProgram(model!, { base: window.location.origin, check, signal });
      } finally {
        check.close();
      }
    },
    enabled: model !== null,
    retry: false,
    staleTime: Infinity,
    // A decision changed is a program written again: the last one stays the preview's meanwhile.
    placeholderData: keepPreviousData,
  });

  const failures: TaskFailure[] = [
    ...(inferred.isError ? [{ task: "mapping" as const, problem: inferred.error, retry: () => void inferred.refetch() }] : []),
    ...(mapped.isError ? [{ task: "mapping" as const, problem: mapped.error, retry: () => void mapped.refetch() }] : []),
  ];

  return {
    connections: readableConnections,
    list,
    selected,
    vocabularies,
    reading: picked.length > 0 && about !== undefined && read.isPending ? { done: 0, total: picked.length } : null,
    problems,
    understanding: { things: profiled ? thingsOf(profiled, picked) : [], relations },
    decisions,
    failures,
    pick,
    drop,
    choose: (decision, option) => setChosen((prev) => ({ ...prev, [decision]: option })),
    // The mapping's program once it holds; until then the picked files' bindings.
    program: mapped.data ?? scriptOnly(every.map((f) => f.line).join("\n")),
    files: [...chosenFiles.keys()].map(locationOf),
    mapped: model === null ? null : (mapped.data ?? keptProgram),
    writing: inferred.isFetching || mapped.isFetching,
  };
}

/**
 * The question chips, once the preview has a graph: Ask's specs written from it and held by Ask's
 * oracles over it (`offersOf`), `null` until then. Asked once per graph.
 */
export function useOffers(graph: AttachedGraph | null): QuestionOffer[] | null {
  const offered = useQuery({
    queryKey: ["assistant", "offers", graph?.name],
    queryFn: async () => (await offersOf(graph!)).map((r, i): QuestionOffer => ({ id: `offer-${i}`, ...r })),
    enabled: graph !== null,
    retry: false,
    staleTime: Infinity,
  });
  return graph === null ? null : (offered.data ?? null);
}
