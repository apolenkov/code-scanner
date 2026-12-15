import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openHistory } from "@codescan/history";
import { expect, it } from "vitest";

import { createStateCell, setCell } from "../../scan-command/state-cell.js";
import { request } from "../../test-utils/async-fixture/central-history.fixture.js";
import { beginCentralRun, type RunHistorySummary } from "../run.js";
import type {
  SplitObject0001Type,
  SplitObject0002Type,
  SplitObject0003Type,
  SplitObject0004Type,
  SplitObject0005Type,
  SplitObject0006Type,
  SplitStep0004Context,
  SplitStep0009Context,
  SplitStep0013Context,
  SplitStep0024Context,
  SplitStep0027Context,
  StreamCaseItem,
} from "./helper-1.fixture.js";
import {
  splitStep0002,
  splitStep0006,
  splitStep0007,
  splitStep0008,
  splitStep0010,
  splitStep0014,
  splitStep0017,
  splitStep0018,
} from "./helper-1.fixture.js";

async function splitStep0004(splitContext: SplitStep0004Context): Promise<void> {
  const { reader, summary, completedRunId, root } = splitContext;
  try {
    expect(reader.getScan("stream-scan")).toMatchObject({
      status: "completed",
      streams: ["oss", "agw"],
      summary: { usage: summary(7).usage },
    });
    expect(reader.files("stream-scan")[0]?.streams.get("agw")).toBe("skipped");
    expect(reader.scanRuns("stream-scan")).toMatchObject([
      { kind: "scan", status: "completed" },
      {
        id: completedRunId.get(),
        kind: "stream",
        status: "completed",
        detail: { usage: summary(7).usage },
      },
      { kind: "stream", status: "stopped-manual" },
    ]);
  } finally {
    reader.close();
    await rm(root, { recursive: true, force: true });
  }
}

interface SplitStep0005Context {
  readonly path: string;
  readonly scanId: string;
  readonly item: StreamCaseItem;
  readonly runId: import("../../scan-command/state-cell.js").StateCell<number>;
}

function splitStep0005(splitContext: SplitStep0005Context): void {
  const { path, scanId, item, runId } = splitContext;
  const reader = openHistory(path);
  try {
    expect(reader.getScan(scanId)?.streams).toEqual([item.coverage]);
    expect(reader.scanRuns(scanId)[1]).toMatchObject({
      id: runId.get(),
      kind: "stream",
      streamKey: item.streamKey,
      status: "completed",
    });
    if (item.streamKey === "oss:fio") {
      expect(reader.files(scanId)[0]?.streams.get("oss")).toBe("skipped");
    }
  } finally {
    reader.close();
  }
}

async function splitStep0009(splitContext: SplitStep0009Context): Promise<void> {
  const { path, summary, completedRunId, root } = splitContext;
  const stopped = beginCentralRun(openHistory(path), new AbortController(), "stream-scan");
  try {
    stopped.openStreamRun({
      streamKey: "pi",
      detectorFp: "pi@1.0.0",
      inputFp: "pi-input-fingerprint",
      startedAt: 300,
    });
    stopped.finish("stopped-manual", undefined);
  } finally {
    stopped.close();
  }
  const reader = openHistory(path);
  await splitStep0004({ reader, summary, completedRunId, root });
}

async function splitStep0011(
  path: string,
  summary: RunHistorySummary,
  root: string,
): Promise<void> {
  await splitStep0006(path, summary, root);
}

async function splitStep0012(path: string, root: string): Promise<void> {
  await splitStep0008(path, root);
}

async function splitStep0013(splitContext: SplitStep0013Context): Promise<void> {
  const { completedRunId, added, summary, path, root } = splitContext;
  try {
    setCell(
      completedRunId,
      added.openStreamRun({
        streamKey: "agw",
        detectorFp: "agw@1.0.0",
        inputFp: "agw-input-fingerprint",
        startedAt: 200,
      }),
    );
    added.mergeStreamSkipped("agw", ["src/a.ts"]);
    added.finish("completed", summary(7));
  } finally {
    added.close();
  }
  await splitStep0009({ path, summary, completedRunId, root });
}

async function splitStep0015(
  path: string,
  summary: RunHistorySummary,
  root: string,
): Promise<void> {
  await splitStep0011(path, summary, root);
}

async function splitStep0016(path: string, root: string): Promise<void> {
  await splitStep0012(path, root);
}

async function splitStep0019(
  path: string,
  summary: RunHistorySummary,
  root: string,
): Promise<void> {
  await splitStep0015(path, summary, root);
}

async function splitStep0020(path: string, root: string): Promise<void> {
  await splitStep0016(path, root);
}

function splitStep0021(stopped: import("../run.js").CentralRun, path: string): void {
  try {
    stopped.openStreamRun({
      streamKey: "oss:gitleaks",
      detectorFp: "gitleaks@1.0.0",
      inputFp: "gitleaks-input",
      startedAt: 300,
    });
    stopped.finish("stopped-manual", undefined);
  } finally {
    stopped.close();
  }
  splitStep0018(path);
}

async function splitStep0022(
  path: string,
  summary: RunHistorySummary,
  root: string,
): Promise<void> {
  await splitStep0019(path, summary, root);
}

async function splitStep0023(path: string, root: string): Promise<void> {
  await splitStep0020(path, root);
}

function splitStep0024(splitContext: SplitStep0024Context): void {
  const { index, startScan, item, path } = splitContext;
  const scanId = `stream-key-${String(index)}`;
  startScan(scanId, item.streamKey === "oss:fio");
  const streamRun = beginCentralRun(openHistory(path), new AbortController(), scanId);
  const runId = createStateCell<number>(undefined as unknown as number);
  try {
    splitStep0014(runId, streamRun, item);
  } finally {
    streamRun.close();
  }
  splitStep0005({ path, scanId, item, runId });
}

async function splitStep0025(
  path: string,
  summary: RunHistorySummary,
  root: string,
): Promise<void> {
  await splitStep0022(path, summary, root);
}

async function splitStep0026(path: string, root: string): Promise<void> {
  await splitStep0023(path, root);
}

async function splitStep0027(splitContext: SplitStep0027Context): Promise<void> {
  const { cases, startScan, path, root } = splitContext;
  try {
    Array.from(cases.entries()).forEach(([index, item]) => {
      {
        splitStep0024({ index, startScan, item, path });
      }
    });

    startScan("stopped-oss-stream");
    const stopped = beginCentralRun(openHistory(path), new AbortController(), "stopped-oss-stream");
    splitStep0021(stopped, path);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

async function splitStep0028(
  path: string,
  summary: RunHistorySummary,
  root: string,
): Promise<void> {
  await splitStep0025(path, summary, root);
}

async function splitStep0029(path: string, root: string): Promise<void> {
  await splitStep0026(path, root);
}

async function splitStep0030(
  path: string,
  summary: RunHistorySummary,
  root: string,
): Promise<void> {
  await splitStep0028(path, summary, root);
}

async function splitStep0031(path: string, root: string): Promise<void> {
  await splitStep0029(path, root);
}

async function splitStep0032(
  path: string,
  summary: RunHistorySummary,
  root: string,
): Promise<void> {
  await splitStep0030(path, summary, root);
}

async function splitStep0033(path: string, root: string): Promise<void> {
  await splitStep0031(path, root);
}

async function splitStep0034(
  path: string,
  summary: RunHistorySummary,
  root: string,
): Promise<void> {
  await splitStep0032(path, summary, root);
}

async function splitStep0035(path: string, root: string): Promise<void> {
  await splitStep0033(path, root);
}

export async function splitStep0036(
  path: string,
  summary: RunHistorySummary,
  root: string,
): Promise<void> {
  await splitStep0034(path, summary, root);
}

export async function splitStep0037(path: string, root: string): Promise<void> {
  await splitStep0035(path, root);
}

function splitObject0001(): SplitObject0001Type {
  return {
    mode: "triage",
    threshold: 0.42,
    eligible: 1,
    selected: 1,
    checked: 1,
    notSelected: 0,
    errors: 0,
    technicalSkipped: 0,
    calls: 1,
  };
}

function splitObject0002(sha256: string): SplitObject0002Type {
  return {
    members: [
      {
        path: "src/b.ts",
        absPath: "/repo/src/b.ts",
        mode: 0o10_0644,
        sha256,
        sizeBytes: 1,
      },
    ],
    paths: ["src/b.ts"],
  };
}

export function splitObject0003(): SplitObject0003Type {
  return {
    pi: {
      piCoverage: {
        ...splitObject0001(),
      },
      piProvenance: {
        providerId: "gateway",
        modelId: "pi-model",
        modelRevision: "unknown",
        routeFingerprint: "route-9f4e",
        detectorVersion: "pi@1",
        contractVersion: "pi-review-v1",
      },
    },
    timings: { totalWallMs: 12, piCallMs: 3 },
  };
}

export function splitObject0004(): SplitObject0004Type {
  return {
    targetDir: "/repo",
    streams: ["oss"],
    configHash: "crash-fingerprint",
    reveal: false,
    total: 2,
    startedAt: 100,
    request,
  };
}

function splitObject0005(): SplitObject0005Type {
  return {
    findings: [],
    errorCode: undefined,
    diagnostics: [],
    usageByDetector: new Map(),
    piCalled: false,
    perStream: new Map([["oss", "checked"]]),
  };
}

export function splitObject0006(sha256: string): SplitObject0006Type {
  return {
    scan: {
      group: {
        canonical: {
          path: "src/b.ts",
          absPath: "/repo/src/b.ts",
          mode: 0o10_0644,
          sha256,
          sizeBytes: 1,
        },
        ...splitObject0002(sha256),
      },
      ...splitObject0005(),
    },
    resumeKeys: [`${sha256}|oss`],
  };
}

function splitStep0050(): void {
  it("stores base detector ids in scan coverage and exact keys on stream runs", async () => {
    const root = await mkdtemp(join(tmpdir(), "codescan-central-stream-key-"));
    const path = join(root, "history.db");
    const cases = [
      { streamKey: "oss:fio", coverage: "oss" },
      { streamKey: "oss:gitleaks", coverage: "oss" },
      { streamKey: "oss:future", coverage: "oss:future" },
      { streamKey: "agw", coverage: "agw" },
      { streamKey: "custom-http", coverage: "custom-http" },
    ] as const;
    const startScan = (scanId: string, withExistingFile = false): void => {
      const run = beginCentralRun(openHistory(path), new AbortController(), scanId);
      splitStep0010(run, withExistingFile);
    };

    await splitStep0027({ cases, startScan, path, root });
  });
}

async function splitStep0051(
  first: import("../run.js").CentralRun,
  path: string,
  root: string,
): Promise<void> {
  const firstRunId = createStateCell<number>(undefined as unknown as number);
  try {
    splitStep0002(firstRunId, first);
  } finally {
    first.close();
  }
  const resumed = beginCentralRun(openHistory(path), new AbortController(), "resume-scan");
  try {
    const resumedRunId = resumed.resumeScan({ startedAt: 200 });
    expect(resumed.scanId).toBe(first.scanId);
    expect(resumedRunId).not.toBe(firstRunId.get());
    resumed.finish("completed", undefined);
  } finally {
    resumed.close();
  }
  await splitStep0007(path, firstRunId, root);
}

async function splitStep0054(
  path: string,
  summary: (piCalls: number) => {
    durationMs: number;
    usage: { piCalls: number; piAttempts: number; piTokens: { input: number; output: number } };
    counts: {
      files: number;
      findings: number;
      flagged: number;
      clean: number;
      skipped: number;
      errors: number;
    };
  },
  root: string,
): Promise<void> {
  const initial = beginCentralRun(openHistory(path), new AbortController(), "stream-scan");
  try {
    splitStep0017(initial, summary);
  } finally {
    initial.close();
  }
  const added = beginCentralRun(openHistory(path), new AbortController(), "stream-scan");
  const completedRunId = createStateCell<number>(undefined as unknown as number);
  await splitStep0013({ completedRunId, added, summary, path, root });
}

export async function splitStep0056(): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "codescan-central-resume-"));
  const path = join(root, "history.db");
  const first = beginCentralRun(openHistory(path), new AbortController(), "resume-scan");
  await splitStep0051(first, path, root);
}

export function splitStep0057(): void {
  it("finishes stream runs without changing scan status and marks only completed coverage", async () => {
    const root = await mkdtemp(join(tmpdir(), "codescan-central-stream-"));
    const path = join(root, "history.db");
    const summary = (piCalls: number) => ({
      durationMs: 1,
      usage: {
        piCalls,
        piAttempts: piCalls,
        piTokens: { input: piCalls * 10, output: piCalls },
      },
      counts: {
        files: 1,
        findings: 1,
        flagged: 1,
        clean: 0,
        skipped: 0,
        errors: 0,
      },
    });
    await splitStep0054(path, summary, root);
  });
  splitStep0050();
}
