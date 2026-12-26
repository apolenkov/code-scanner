// computeGates state table: file rows, runs, the skipped ledger and the
// live job fold into one lane per stream.

import type { DetectorId } from "@codescan/core";
import { sha256Hex } from "@codescan/core";
import type { HistoryFileRow, ScanRecord } from "@codescan/history";
import { type HistoryStore, openHistory } from "@codescan/history";
import { expect, it } from "vitest";

import { ossScanRecord } from "../../test-utils/ui/oss-scan-record.fixture.js";
import { assertStreamRequest, ossJobMode } from "../add-stream/add-stream-validate.js";
import type { GatesInput } from "./gates.js";
import { computeGates } from "./gates.js";
import { unfinishedTools } from "./stopped-streams.js";

const row = (
  path: string,
  streams: Readonly<Record<string, string>>,
  errorCode?: string,
): HistoryFileRow => ({
  path,
  sha256: "sha",
  verdict: "clean",
  skipReason: undefined,
  errorCode,
  streams: new Map(Object.entries(streams) as [DetectorId, "checked" | "skipped" | "error"][]),
});

const input = (over: Partial<GatesInput> = {}): GatesInput => ({
  files: [],
  streams: ["oss", "pi"],
  runs: [],
  status: "completed",
  skipped: [],
  live: false,
  ...over,
});

const unreadFile = (): HistoryFileRow => ({
  ...row("locked.txt", { oss: "skipped" }, "file-read-failed"),
  verdict: "error",
});

const routineSkippedScan = (): ScanRecord => ossScanRecord({});

type GatesRun = GatesInput["runs"][number];

const runningStreamRun = (): GatesRun => ({
  id: 7,
  scanId: "s1",
  kind: "stream",
  streamKey: "pi",
  detectorFp: "pi@1",
  inputFp: "cfg",
  status: "running",
  startedAt: 1,
  finishedAt: undefined,
  doneAtStart: 0,
  doneAtEnd: undefined,
  detail: undefined,
});

it("reports ok for fully checked streams", () => {
  const gates = computeGates(
    input({
      files: [
        row("a.ts", { oss: "checked", pi: "checked" }),
        row("b.ts", { oss: "checked", pi: "checked" }),
      ],
    }),
  );
  expect(gates.oss).toMatchObject({
    state: "ok",
    errors: 0,
    pendingFiles: 0,
  });
  expect(gates.pi?.state).toBe("ok");
});

it("counts errors with the top error code", () => {
  const gates = computeGates(
    input({
      files: [
        row("a.ts", { oss: "error", pi: "checked" }, "flaky"),
        row("b.ts", { oss: "error", pi: "checked" }, "flaky"),
        row("c.ts", { oss: "error", pi: "checked" }, "other"),
        row("d.ts", { oss: "checked", pi: "checked" }),
      ],
    }),
  );
  expect(gates.oss).toMatchObject({
    state: "errors",
    errors: 3,
    pendingFiles: 3,
    lastError: "flaky",
  });
});

it("marks skipped running scans", () => {
  const files = [row("a.ts", { oss: "checked", pi: "skipped" })];
  expect(computeGates(input({ files, status: "running", skipped: ["pi"] })).pi?.state).toBe(
    "skipped",
  );
});

it("marks skipped finished scans as awaiting finish", () => {
  const files = [row("a.ts", { oss: "checked", pi: "skipped" })];
  expect(computeGates(input({ files, status: "completed", skipped: ["pi"] })).pi?.state).toBe(
    "awaiting-finish",
  );
});

it("marks live retry jobs as retrying", () => {
  const files = [row("a.ts", { oss: "checked", pi: "error" }, "flaky")];
  const retrying = computeGates(input({ files, live: true, retryAttempts: new Map([["pi", 1]]) }));
  expect(retrying.pi).toMatchObject({
    state: "retrying",
    attempt: 1,
  });
});

it("marks terminal error tails as errors", () => {
  const files = [row("a.ts", { oss: "checked", pi: "error" }, "flaky")];
  const tails = computeGates(input({ files }));
  expect(tails.pi?.state).toBe("errors");
});

it("counts an unread file as an error, as the coverage does", () => {
  const gates = computeGates(
    input({ files: [unreadFile()], streams: ["oss", "pi"], maxAttempts: 2 }),
  );
  expect(gates.oss).toEqual({
    state: "errors",
    errors: 1,
    pendingFiles: 0,
    maxAttempts: 2,
    lastError: "file-read-failed",
  });
});

it("does not fabricate a pending tail for pi on an unread file", () => {
  const gates = computeGates(
    input({ files: [unreadFile()], streams: ["oss", "pi"], maxAttempts: 2 }),
  );
  expect(gates.pi).toMatchObject({
    state: "ok",
    errors: 0,
    pendingFiles: 0,
  });
  expect(gates.pi).not.toHaveProperty("attempt");
});

it("keeps an unread skipped-ledger file out of pending tails", () => {
  const ledger = computeGates(
    input({
      files: [unreadFile()],
      streams: ["oss"],
      status: "running",
      skipped: ["oss"],
    }),
  );
  expect(ledger.oss).toMatchObject({
    state: "skipped",
    errors: 1,
    pendingFiles: 0,
  });
});

it("treats routine skipped files as clean, not retrying", () => {
  const gates = computeGates(
    input({
      files: [row("a.ts", { oss: "checked", pi: "skipped" })],
    }),
  );
  expect(gates.pi).toMatchObject({
    state: "ok",
    errors: 0,
    pendingFiles: 0,
  });
  expect(gates.oss?.state).toBe("ok");
});

it("counts skipped as tails only with a skipped ledger entry", () => {
  const routine = computeGates(
    input({
      files: [row("a.ts", { oss: "checked", pi: "skipped" })],
    }),
  );
  expect(routine.pi?.pendingFiles).toBe(0);
  const flagged = computeGates(
    input({
      files: [row("a.ts", { oss: "checked", pi: "skipped" })],
      status: "completed",
      skipped: ["pi"],
    }),
  );
  expect(flagged.pi?.state).toBe("awaiting-finish");
  expect(flagged.pi?.pendingFiles).toBe(1);
});

it("counts missing stream entries and errors as tails", () => {
  const missing = computeGates(
    input({
      files: [
        {
          path: "a.ts",
          sha256: "sha",
          verdict: "clean",
          skipReason: undefined,
          errorCode: undefined,
          streams: new Map([["oss", "checked"] as const]),
        },
      ],
    }),
  );
  expect(missing.pi?.pendingFiles).toBe(1);
  expect(missing.pi?.state).toBe("retrying");
});

it("reports exhausted attempts on terminal errors", () => {
  const gates = computeGates(
    input({
      files: [row("a.ts", { oss: "error" }, "flaky")],
      maxAttempts: 2,
    }),
  );
  expect(gates.oss).toMatchObject({ attempt: 2, maxAttempts: 2 });
  const unbounded = computeGates(input({ files: [row("a.ts", { oss: "error" }, "flaky")] }));
  expect(unbounded.oss).not.toHaveProperty("attempt");
  expect(unbounded.oss).not.toHaveProperty("maxAttempts");
});

it("counts undispatched files as pending from the manifest", () => {
  const gates = computeGates(
    input({
      files: [row("a.ts", { oss: "checked", pi: "checked" })],
      status: "running",
      live: true,
      manifestTotal: 2,
    }),
  );
  expect(gates.oss).toMatchObject({ state: "running", pendingFiles: 1 });
  expect(gates.pi).toMatchObject({ state: "running", pendingFiles: 1 });
});

it("flags a foreign running stream run as retrying", () => {
  const gates = computeGates(
    input({
      files: [row("a.ts", { oss: "checked", pi: "error" }, "flaky")],
      runs: [runningStreamRun()],
    }),
  );
  expect(gates.pi?.state).toBe("retrying");
});

it("rejects retry of a routine skipped binary with invalid-request", () => {
  const files = [row("a.ts", { oss: "skipped" })];
  const gates = computeGates(input({ files, streams: ["oss"], status: "completed" }));
  expect(gates.oss?.state).toBe("ok");
  const scan = routineSkippedScan();
  const store = {
    files: () => files,
    consolidatedFiles: () => files,
    getScan: () => scan,
    manifest: () => [{ path: "a.ts" }],
  } as unknown as Parameters<typeof assertStreamRequest>[0]["store"];
  expect(() => {
    assertStreamRequest({
      store: store,
      scanId: "s1",
      scan: scan,
      runs: [],
      request: { detectorId: "oss" },
      mode: "retry",
    });
  }).toThrow(expect.objectContaining({ code: "invalid-request" }));
});

it("keeps a stopped stream waiting after another stream finishes", () => {
  const files = [
    row("a", { pi: "checked" }),
    row("b", { pi: "skipped" }),
    { ...row("c", { pi: "skipped" }), skipReason: "binary" as const },
    { ...row("d", { pi: "skipped" }), piReason: "pi-file-cap" as const },
  ];
  const runs: GatesRun[] = [
    { ...runningStreamRun(), status: "stopped-manual" },
    { ...runningStreamRun(), streamKey: "agw", status: "completed" },
  ];
  expect(computeGates(input({ files, runs })).pi).toMatchObject({
    state: "awaiting-finish",
    pendingFiles: 1,
  });
  runs.push({ ...runningStreamRun(), status: "completed" });
  expect(computeGates(input({ files, runs })).pi?.state).toBe("ok");
});

it("counts only unfinished work on ordinary stop", () => {
  const files = [
    row("a", { oss: "skipped" }),
    { ...row("b", { oss: "skipped" }), skipReason: "size" as const },
  ];
  expect(computeGates(input({ files, status: "stopped-manual" })).oss?.pendingFiles).toBe(1);
});

it("leaves empty files settled when the gateway stops", () => {
  const files = [{ ...row("empty", { agw: "skipped" }), sha256: sha256Hex("") }];
  expect(
    computeGates(input({ files, streams: ["agw"], status: "stopped-deadline" })).agw?.pendingFiles,
  ).toBe(0);
});

it("does not offer finish for an unread file after a stopped retry", () => {
  const runs = [{ ...runningStreamRun(), streamKey: "oss", status: "stopped-manual" as const }];
  expect(computeGates(input({ files: [unreadFile()], runs })).oss?.state).toBe("errors");
});

it.each(["running", "failed"] as const)(
  "keeps a %s retry recoverable without an owner",
  (status) => {
    const files = [row("a.ts", { pi: "skipped" })];
    const runs = [{ ...runningStreamRun(), status }];
    expect(computeGates(input({ files, runs })).pi).toMatchObject({
      state: "awaiting-finish",
      pendingFiles: 1,
    });
  },
);

it("only attributes a live lease to the latest retry", () => {
  const files = [row("a.ts", { pi: "skipped", agw: "skipped" })];
  const runs = [runningStreamRun(), { ...runningStreamRun(), id: 8, streamKey: "agw" }];
  const gates = computeGates(input({ files, runs, live: true, streams: ["pi", "agw"] }));
  expect(gates.pi?.state).toBe("awaiting-finish");
  expect(gates.agw?.state).toBe("retrying");
});

it("keeps an unfinished OSS tool visible across another tool's success", () => {
  const files = [row("a.ts", { oss: "checked" })];
  const runs: GatesRun[] = [
    { ...runningStreamRun(), streamKey: "oss:gitleaks", status: "stopped-manual" },
    { ...runningStreamRun(), streamKey: "oss:fio", status: "completed" },
  ];
  expect(computeGates(input({ files, runs })).oss?.state).toBe("awaiting-finish");
  expect(computeGates(input({ files, runs })).oss?.pendingTool).toBe("gitleaks");
  runs.push({ ...runningStreamRun(), streamKey: "oss:gitleaks", status: "completed" });
  expect(computeGates(input({ files, runs })).oss?.state).toBe("ok");
});

it("settles empty files when Pi stops", () => {
  const files = [{ ...row("empty", { pi: "skipped" }), sha256: sha256Hex("") }];
  expect(computeGates(input({ files, status: "stopped-manual" })).pi?.pendingFiles).toBe(0);
});

const selectionTools = {
  oss: ["gitleaks", "fio"],
  "oss:gitleaks": ["gitleaks"],
  "oss:fio": ["fio"],
} as const;
const selections = ["oss", "oss:gitleaks", "oss:fio"] as const;
const outcomes = ["completed", "stopped-manual", "stopped-deadline", "failed", "running"] as const;
const expectedMode = (original: string, key: string) =>
  original === "oss" || original === key ? "retry" : "add";
const cases = selections.flatMap((original) =>
  [undefined, ...selections].flatMap((added) =>
    outcomes.map((status) => ({ original, added, status })),
  ),
);

// Running without a live owner represents an abandoned job. An already
// covered selection can only be retried, never added a second time.
it.each(cases)("resolves $original then $added ($status)", ({ original, added, status }) => {
  const streamKey = added ?? original;
  const run = { ...runningStreamRun(), streamKey, status };
  const runs: GatesRun[] =
    added === undefined ? [run] : [{ ...run, streamKey: original, status: "completed" }, run];
  const files = [row("a.ts", { oss: "checked" })];
  const gate = () => computeGates(input({ files, runs })).oss?.state;
  const done = status === "completed";
  expect(gate()).toBe(done ? "ok" : "awaiting-finish");
  const expected = selectionTools[streamKey];
  if (!done) {
    const scan = ossScanRecord({ ossTools: selectionTools[original] });
    expect(ossJobMode(scan, unfinishedTools(runs))).toBe(expectedMode(original, streamKey));
  }
  expect(unfinishedTools(runs)).toEqual(done ? [] : expected);
  runs.push({ ...run, status: "completed" });
  expect(gate()).toBe("ok");
  expect(unfinishedTools(runs)).toEqual([]);
});

type Selection = (typeof selections)[number];
interface Step {
  readonly key: Selection;
  readonly status: "completed" | "stopped-manual";
}

const steps = selections.flatMap((key) =>
  (["completed", "stopped-manual"] as const).map((status) => ({ key, status })),
);
const traces = (depth: number): readonly (readonly Step[])[] =>
  depth === 0
    ? [[]]
    : [[], ...steps.flatMap((step) => traces(depth - 1).map((rest) => [step, ...rest]))];

const replay = (store: HistoryStore, original: Selection, trace: readonly Step[]) => {
  const scan = ossScanRecord({ ossTools: selectionTools[original] });
  const id = JSON.stringify([original, trace]);
  if (scan.request === undefined || scan.headSha === undefined)
    throw new Error("missing scan inputs");
  store.openScan({ ...scan, id, total: 1, headSha: scan.headSha, request: scan.request });
  store.setStreamSkipped(id, ["oss"]);
  store.finishScan(id, "completed", {}, 2);
  trace.forEach(({ key, status }) => {
    const run = store.openStreamRun(id, key, "oss@1", "cfg");
    store.finishScanRun(run, { status });
  });
  return { runs: store.scanRuns(id), skipped: store.getScan(id)?.streamState?.skipped ?? [] };
};

const expectedState = (original: Selection, trace: readonly Step[]) => {
  // A skipped full selection requires a full run even after separate subset runs.
  if (original === "oss" && !trace.some(({ key }) => key === "oss")) return "awaiting-finish";
  const selected = [original, ...trace.map((step) => step.key)].flatMap(
    (key) => selectionTools[key],
  );
  const finished = selected.every(
    (tool) =>
      trace.findLast(({ key }) => selectionTools[key].some((item) => item === tool))?.status ===
      "completed",
  );
  return finished ? "ok" : "awaiting-finish";
};

it.each(selections)("tracks skipped %s across additions, stops and retries", (original) => {
  const store = openHistory(":memory:");
  try {
    traces(3).forEach((trace) => {
      const files = [row("a.ts", { oss: "checked" })];
      const expected = expectedState(original, trace);
      const runs = trace.map(({ key, status }) => ({
        ...runningStreamRun(),
        streamKey: key,
        status,
      }));
      const skipped = trace.some(({ key }) => key === "oss" || key === original) ? [] : ["oss"];
      const label = JSON.stringify(trace);
      expect(computeGates(input({ files, runs, skipped })).oss?.state, label).toBe(expected);
      const saved = replay(store, original, trace);
      expect(computeGates(input({ files, ...saved })).oss?.state, label).toBe(expected);
    });
  } finally {
    store.close();
  }
});

it("distinguishes an active stream from a stale retry", () => {
  const files = [row("a.ts", { pi: "skipped" })];
  const runs = [runningStreamRun()];
  expect(computeGates(input({ files, runs, live: true })).pi?.activeRetry).toBe(true);
  expect(computeGates(input({ files, runs, live: false })).pi?.activeRetry).toBeUndefined();
});

it("keeps added gitleaks waiting across a resume of pi", () => {
  const run = runningStreamRun();
  const gates = computeGates(
    input({
      streams: ["pi", "oss"],
      request: { streams: ["pi"] },
      files: [row("x", { pi: "checked", oss: "checked" })],
      runs: [
        { ...run, streamKey: "oss:gitleaks", status: "stopped-manual" },
        { ...run, streamKey: "oss:fio", status: "completed" },
        { ...run, kind: "scan", streamKey: undefined, status: "completed" },
      ],
    }),
  );
  expect(gates.oss?.pendingTool).toBe("gitleaks");
});
