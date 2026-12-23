import { describe, expect, it } from "vitest";

import { toStored } from "@/lib/assistant-conversation";
import {
  converse,
  graphName,
  messagesOf,
  NO_REPLIES,
  type Replies,
  restore,
} from "./conversation";
import type { DecisionItem } from "./model";
import { scriptOnly } from "@/lib/fossil/program";

/** Two right answers: taken at the one recommended, and the person's to change. */
const award: DecisionItem = {
  decision: {
    id: "award-key",
    question: "When two people share a Nobel, do you count one award or two?",
    options: [
      { id: "two", label: "Two, one per person" },
      { id: "one", label: "One, shared" },
    ],
  },
  assumed: "two",
  chosen: null,
};

/** A safe default, taken. */
const assumed: DecisionItem = {
  decision: {
    id: "share",
    question: "Is “share” a fraction of the prize, or an amount?",
    options: [
      { id: "fraction", label: "A fraction of the prize" },
      { id: "amount", label: "An amount of money" },
    ],
  },
  assumed: "fraction",
  chosen: null,
};

const picked = new Set(["nobel:laureates.csv", "nobel:awards.csv"]);
const sent: Replies = { about: "" };
const program = scriptOnly("program");

describe("the conversation", () => {
  it("is empty until the first message — the files and what they are about — is sent, and waits on it", () => {
    const { turns, waiting } = converse(
      { selected: new Set(), reading: null, decisions: null, program: null },
      NO_REPLIES,
    );
    expect(turns).toEqual([]);
    expect(waiting).toBe("send");
  });

  it("sends the files and what they are about as one message, counted by connection, and reads them under it", () => {
    const reading = { done: 4, total: 6 };
    const at = converse(
      {
        selected: new Set([...picked, "openflights:airports.csv"]),
        reading,
        decisions: null,
        program: null,
      },
      { about: "Nobel prizes" },
    );
    expect(at.turns).toEqual([
      {
        kind: "sent",
        sources: [
          { connection: "nobel", files: 2 },
          { connection: "openflights", files: 1 },
        ],
        about: "Nobel prizes",
      },
    ]);
    expect(at.waiting).toBe("reading");
  });

  it("says what is in the data and each decision as what was assumed, and waits on nothing after", () => {
    const at = converse(
      {
        selected: picked,
        reading: null,
        decisions: [award, assumed],
        program: null,
      },
      sent,
    );
    expect(at.turns.map((t) => t.kind)).toEqual([
      "sent",
      "understood",
      "assumed",
      "assumed",
    ]);
    expect(at.waiting).toBeNull();
  });

  it("a decision the person changed stays where it was assumed", () => {
    const { turns } = converse(
      {
        selected: picked,
        reading: null,
        decisions: [{ ...award, chosen: "one" }, assumed],
        program,
      },
      sent,
    );
    expect(turns.slice(1).map((t) => t.kind)).toEqual([
      "understood",
      "assumed",
      "assumed",
      "plan",
    ]);
  });

  it("ends on the plan once the program is written, and a graph built from it closes the conversation", () => {
    const data = { selected: picked, reading: null, decisions: [], program };
    expect(converse(data, sent).turns.at(-1)?.kind).toBe("plan");
    expect(
      converse({ ...data, build: { state: "building", graphId: "g" } }, sent)
        .closed,
    ).toBe(false);
    const done = converse(
      { ...data, build: { state: "done", graphId: "g" } },
      sent,
    );
    expect(done.closed).toBe(true);
    expect(done.turns.at(-1)?.kind).toBe("plan");
  });
});

describe("what a turn says", () => {
  it("names the graph after the connections it was read through", () => {
    expect(
      graphName([
        { connection: "Nobel laureates", path: "a.csv" },
        { connection: "Nobel laureates", path: "b.csv" },
      ]),
    ).toBe("Nobel laureates");
    expect(
      graphName([
        { connection: "a", path: "x" },
        { connection: "b", path: "y" },
      ]),
    ).toBe("a, b");
    expect(graphName([])).toBe("New graph");
  });
});

describe("what is kept of the conversation", () => {
  const files = [
    { connection: "nobel", path: "laureates.csv" },
    { connection: "nobel", path: "awards.csv" },
  ];
  const done: Replies = { about: "Nobel prizes" };
  const turnsOf = (
    decisions: DecisionItem[],
    written: typeof program | null = program,
  ) =>
    converse(
      { selected: picked, reading: null, decisions, program: written },
      done,
    ).turns;

  it("is a message per turn, its kind and what the person sent or chose — nothing the gate strips", () => {
    const messages = messagesOf(
      turnsOf([{ ...award, chosen: "one" }, assumed]),
      { files, program },
    );
    expect(toStored(messages)).toEqual(messages);
    expect(messages.map((m) => `${m.role}:${m.id}`)).toEqual([
      "user:sent",
      "assistant:understood",
      "assistant:assumed:award-key",
      "assistant:assumed:share",
      "assistant:plan",
    ]);
    const parts = (id: string) =>
      messages.find((m) => m.id === id)!.parts.slice(1);
    // One message, the files and what they are about together.
    expect(parts("sent")).toEqual([
      { type: "data-files", data: { files } },
      { type: "data-about", data: { text: "Nobel prizes" } },
    ]);
    expect(parts("assumed:award-key")).toEqual([
      {
        type: "data-decision",
        data: { decision: award.decision, option: "one", assumed: false },
      },
    ]);
    expect(parts("assumed:share")).toEqual([
      {
        type: "data-decision",
        data: { decision: assumed.decision, option: "fraction", assumed: true },
      },
    ]);
    // The program written is kept on the plan that asks to build it.
    expect(parts("plan")).toEqual([
      { type: "data-program", data: { program: "program", documents: {} } },
    ]);
  });

  it("is opened again where it stood: the files, what it is about, the person's choices, the program", () => {
    const messages = toStored(
      messagesOf(turnsOf([{ ...award, chosen: "one" }, assumed]), {
        files,
        program,
      }),
    );
    const restored = restore(messages);
    expect(restored).toEqual({
      replies: done,
      files,
      chosen: { "award-key": "one" },
      program,
    });
    // Started from it, the conversation says the same turns again.
    const again = converse(
      {
        selected: picked,
        reading: null,
        decisions: [{ ...award, chosen: "one" }, assumed],
        program: restored.program,
      },
      restored.replies,
    );
    expect(again.turns.map((t) => t.kind)).toEqual(
      turnsOf([{ ...award, chosen: "one" }, assumed]).map((t) => t.kind),
    );
  });

  it("an assumption is the default's to take again, and a change the person's", () => {
    expect(
      restore(
        messagesOf(turnsOf([award, assumed], null), { files, program: null }),
      ).chosen,
    ).toEqual({});
    expect(
      restore(
        messagesOf(turnsOf([{ ...assumed, chosen: "amount" }], null), {
          files,
          program: null,
        }),
      ).chosen,
    ).toEqual({ share: "amount" });
  });

  it("a new conversation, or one that never sent its first message, starts at the composer", () => {
    expect(restore([])).toEqual({
      replies: NO_REPLIES,
      files: [],
      chosen: {},
      program: null,
    });
    const unsent = messagesOf(
      converse(
        { selected: new Set(), reading: null, decisions: null, program: null },
        NO_REPLIES,
      ).turns,
      { files: [], program: null },
    );
    expect(restore(unsent).replies).toEqual(NO_REPLIES);
  });
});
