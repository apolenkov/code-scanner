import { type DetectorId, type GroupCompleted, reportedStatus } from "@codescan/core";

import { fileVerdictParts } from "../history-contract/history-rows.js";
import type { GroupStreamStatus, HistoryFileRow } from "../history-contract/history-store.js";
import { piFieldsForGroup, piStreamStatusOf } from "../pi-added/pi-file-state.js";
import { persistResumeKeys } from "../pi-added/resume-key-writes.js";
import type { FileWritesCtx } from "./file-writes-context.js";
import { fileState, storedFlagged } from "./file-writes-context.js";
import { insertFindings, supersedeCheckedStreams } from "./finding-writes.js";

interface RunReference {
  readonly scanId: string;
  readonly owner: string | undefined;
  readonly runId: number | undefined;
}

const assertActiveRun = (ctx: FileWritesCtx, input: RunReference): void => {
  if (input.owner !== undefined && input.runId === undefined) {
    throw new Error("history: fenced recordGroup requires runId");
  }
  if (input.runId === undefined) return;
  const run = ctx.stmts.activeRunById.get(input.runId);
  if (
    run === undefined ||
    String(run.scan_id) !== input.scanId ||
    String(run.status) !== "running"
  ) {
    throw new Error("history: recordGroup runId must be an active run of this scan");
  }
};

/** What one group emission did to the findings table. */
interface Emission {
  readonly findingPaths: ReadonlySet<string>;
  readonly superseded: ReadonlySet<string>;
}

interface GroupPathInput {
  readonly scanId: string;
  readonly group: GroupCompleted;
  readonly path: string;
  readonly prior: HistoryFileRow | undefined;
}

const priorKeepsFlag = (
  ctx: FileWritesCtx,
  input: GroupPathInput & { readonly supersededHere: boolean },
): boolean =>
  input.prior?.verdict === "flagged" &&
  input.prior.sha256 === input.group.sha256 &&
  (!input.supersededHere ||
    storedFlagged(ctx, {
      scanId: input.scanId,
      path: input.path,
      sha256: input.group.sha256,
    }));

const clearedErrorStaysFlagged = (ctx: FileWritesCtx, input: GroupPathInput): boolean =>
  input.prior?.verdict === "error" &&
  input.group.scan.errorCode === undefined &&
  ![...input.group.scan.perStream.values()].includes("error") &&
  storedFlagged(ctx, {
    scanId: input.scanId,
    path: input.path,
    sha256: input.group.sha256,
  });

const groupFlagged = (
  ctx: FileWritesCtx,
  input: GroupPathInput & { readonly emission: Emission },
): boolean =>
  input.emission.findingPaths.has(input.path) ||
  priorKeepsFlag(ctx, { ...input, supersededHere: input.emission.superseded.has(input.path) }) ||
  clearedErrorStaysFlagged(ctx, input);

interface RecordFileInput {
  readonly scanId: string;
  readonly group: GroupCompleted;
  readonly emission: Emission;
  readonly path: string;
}

const groupStreamUpdates = (
  group: GroupCompleted,
): readonly (readonly [DetectorId, GroupStreamStatus])[] => {
  const perStream = [...group.scan.perStream].map(
    ([id, status]) =>
      [id, reportedStatus(group.scan.group, status)] as readonly [DetectorId, GroupStreamStatus],
  );
  const piStatus = piStreamStatusOf(group);
  if (piStatus === undefined) return perStream;
  return [...perStream, ["pi", reportedStatus(group.scan.group, piStatus)] as const];
};

const mergedGroupStreams = (
  ctx: FileWritesCtx,
  input: RecordFileInput,
): {
  readonly prior: HistoryFileRow | undefined;
  readonly streams: ReadonlyMap<DetectorId, GroupStreamStatus>;
} => {
  const base = fileState(ctx, {
    scanId: input.scanId,
    path: input.path,
    groupSha256: input.group.sha256,
  });
  const updates = groupStreamUpdates(input.group);
  return { prior: base.prior, streams: new Map([...base.streams.entries(), ...updates]) };
};

interface GroupFileVerdictInput extends RecordFileInput {
  readonly prior: HistoryFileRow | undefined;
  readonly streams: ReadonlyMap<DetectorId, GroupStreamStatus>;
}

const groupFileVerdict = (ctx: FileWritesCtx, input: GroupFileVerdictInput) => {
  const flagged = groupFlagged(ctx, {
    scanId: input.scanId,
    group: input.group,
    path: input.path,
    prior: input.prior,
    emission: input.emission,
  });
  const pi = piFieldsForGroup(input.group, input.prior);
  const parts = fileVerdictParts({
    freshErrorCode: input.group.scan.errorCode,
    freshSkipReason: input.group.scan.group.skippedReason,
    streams: input.streams,
    flagged,
    priorErrorCode: input.prior?.errorCode,
    piStatus: pi.status,
  });
  return { ...parts, pi };
};

/** Merge one group's stream results with prior rows for the same bytes. */
const recordFile = (ctx: FileWritesCtx, input: RecordFileInput): void => {
  const { prior, streams } = mergedGroupStreams(ctx, input);
  const { verdict, skipReason, errorCode, pi } = groupFileVerdict(ctx, {
    ...input,
    prior,
    streams,
  });
  ctx.stmts.upsertFile.run(
    input.scanId,
    input.path,
    input.group.sha256,
    verdict,
    skipReason ?? null,
    errorCode ?? null,
    JSON.stringify(Object.fromEntries(streams)),
    pi.status ?? null,
    pi.reason ?? null,
    pi.selection ?? null,
  );
};

export interface RecordGroupInput {
  readonly scanId: string;
  readonly group: GroupCompleted;
  readonly owner: string | undefined;
  readonly runId: number | undefined;
}

const recordGroupPaths = (
  ctx: FileWritesCtx,
  input: RecordGroupInput,
  emission: Emission,
): void => {
  input.group.paths.forEach((path) => {
    recordFile(ctx, {
      scanId: input.scanId,
      group: input.group,
      emission,
      path,
    });
  });
};

export const fencedRecordGroup = (ctx: FileWritesCtx, input: RecordGroupInput): void => {
  ctx.lock.assertOwner(input.owner, input.scanId);
  // Existence is probed inside the write transaction, behind the
  // ownership check — a fenced-out caller learns only ownership loss,
  // never whether the scan id exists.
  const scan = ctx.requireScan(input.scanId);
  assertActiveRun(ctx, {
    scanId: input.scanId,
    owner: input.owner,
    runId: input.runId,
  });
  const superseded = supersedeCheckedStreams(ctx, input.scanId, input.group);
  insertFindings(ctx, {
    scanId: input.scanId,
    group: input.group,
    reveal: scan.reveal,
    runId: input.runId,
  });
  // "This emission flags this path": the re-attributed paths are
  // exactly what paths_json just stored — one set per group lets
  // every row decide coverage without re-reading the findings
  // table. See fileVerdictParts for the verdict precedence.
  const findingPaths = new Set(input.group.scan.findings.flatMap((f) => f.paths));
  recordGroupPaths(ctx, input, { findingPaths, superseded });
  persistResumeKeys({
    statements: ctx.stmts,
    scanId: input.scanId,
    group: input.group,
    runId: input.runId,
  });
};
