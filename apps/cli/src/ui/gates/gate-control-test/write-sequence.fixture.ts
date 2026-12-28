import { DatabaseSync } from "node:sqlite";

import { sha256Hex } from "@codescan/core";
import type { GroupStreamStatus, HistoryStore } from "@codescan/history";

import { completedGroup, scanInput } from "../../../test-utils/ui/ui-fixtures.js";
import { requestSnapshot } from "../../../test-utils/ui/ui-read.fixture.js";
import { piProvenance } from "../../export/export-test/pi-export-fixtures.fixture.js";

const keys = ["oss", "oss:gitleaks", "oss:fio", "agw", "pi"] as const;
const outcomes = ["success", "partial", "failure", "skip", "stop"] as const;
const steps = keys.flatMap((key) => outcomes.map((outcome) => ({ key, outcome })));
type Step = (typeof steps)[number];
export interface Sequence {
  /** The first step comes from an earlier version, which stores no tool marks. */
  readonly earlier?: true;
  readonly steps: readonly Step[];
}

const pairs = steps.flatMap((first) => steps.map((second) => ({ steps: [first, second] })));
// Sample without replacement by walking a permutation of all base-25 triples.
const seed = 1729;
const stride = 7919;
const triples = Array.from({ length: 375 }, (_, index) => {
  const n = seed + index * stride;
  return {
    steps: [1, steps.length, steps.length ** 2].map((place) => {
      const step = steps[Math.floor(n / place) % steps.length];
      if (step === undefined) throw new Error("invalid step");
      return step;
    }),
  };
});
export const sequences = [...pairs, ...triples];

const marks: Readonly<Record<Step["outcome"], readonly [GroupStreamStatus, GroupStreamStatus]>> = {
  success: ["checked", "checked"],
  partial: ["checked", "error"],
  failure: ["error", "error"],
  skip: ["skipped", "skipped"],
  stop: ["checked", "skipped"],
};

const piStamp = (mark: GroupStreamStatus) => ({
  piStatus: mark === "skipped" ? ("technical-skip" as const) : mark,
  piReason: mark === "skipped" ? ("detector-skip" as const) : ("full-mode" as const),
  piSelectionReason: "full-mode" as const,
});

const writeStep = (store: HistoryStore, id: string, { key, outcome }: Step) => {
  const detector = key.startsWith("oss:") ? "oss" : key;
  const runId = store.openStreamRun(id, key, `${detector}@1`, "cfg");
  marks[outcome].forEach((mark, i) => {
    const path = `${String(i)}.ts`;
    const sha256 = sha256Hex(path);
    const base = completedGroup({ paths: [path], sha256, perStream: [[detector, mark]] });
    const group = {
      ...base,
      ...(outcome === "stop" && i === 1 ? { interruptedStreams: [detector] } : {}),
      scan: { ...base.scan, ...(key === "pi" ? piStamp(mark) : {}) },
      resumeKeys: mark === "checked" ? [`${sha256}|${key}`] : [],
    };
    store.recordGroup(id, group, { runId });
  });
  store.finishScanRun(
    runId,
    outcome === "stop"
      ? { status: "stopped-manual" }
      : {
          status: "completed",
          markStream: detector,
        },
  );
};

const piSummary = ({ steps }: Sequence) => {
  const pi = steps.filter((step) => step.key === "pi");
  const last = pi.at(-1);
  if (last === undefined) return {};
  const prior = pi.slice(0, -1).findLast((step) => step.outcome !== "stop");
  const retained =
    last.outcome === "stop" && (prior?.outcome === "failure" || prior?.outcome === "partial");
  const checked = marks[last.outcome].filter((mark) => mark === "checked").length;
  const errors = retained ? 1 : marks[last.outcome].filter((mark) => mark === "error").length;
  return {
    pi: {
      piProvenance,
      piCoverage: {
        mode: "full",
        eligible: 2,
        selected: 2,
        checked,
        errors,
        technicalSkipped: 2 - checked - errors,
        notSelected: 0,
        calls: 0,
      },
    },
  };
};

const finishedAt = 2000;
const dropToolMarks = (db: string, id: string) => {
  const connection = new DatabaseSync(db);
  try {
    connection.prepare("UPDATE files SET oss_states_json = NULL WHERE scan_id = ?").run(id);
  } finally {
    connection.close();
  }
};

interface SequenceTarget {
  readonly store: HistoryStore;
  readonly db: string;
  readonly id: string;
}

export const writeSequence = ({ store, db, id }: SequenceTarget, sequence: Sequence): void => {
  const request = requestSnapshot({ streams: [], detectors: [] });
  store.openScan(scanInput({ id, targetDir: `/repo/${id}`, total: 2, request, streams: [] }));
  store.finishScan(
    id,
    "completed",
    {
      usage: { piTokens: { input: 0, output: 0 }, piCalls: 0 },
      timings: { totalWallMs: 1, piCallMs: 0 },
      ...piSummary(sequence),
    },
    finishedAt,
  );
  sequence.steps.forEach((step, index) => {
    writeStep(store, id, step);
    if (sequence.earlier === true && index === 0) dropToolMarks(db, id);
  });
};
