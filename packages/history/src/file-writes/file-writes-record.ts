import {
  type DetectorId,
  type GroupCompleted,
  OSS_TOOLS,
  type OssTool,
  resumeKey,
} from "@codescan/core";

import type { GroupStreamStatus, HistoryFileRow } from "../history-store.js";
import { fileVerdictParts } from "../rows/history-rows.js";
import type { FileWritesCtx } from "./file-writes-context.js";
import { fileState, storedFlagged } from "./file-writes-context.js";
import { insertFindings, supersedeCheckedStreams } from "./finding-writes.js";
import { groupOutcomes, runTools } from "./group-outcomes.js";
import { piFieldsForGroup } from "./pi-file-state.js";
import { persistResumeKeys } from "./resume-key-writes.js";

interface RunReference {
  readonly scanId: string;
  readonly owner: string | undefined;
  readonly runId: number | undefined;
}

const assertActiveRun = (ctx: FileWritesCtx, input: RunReference): string | undefined => {
  if (input.owner !== undefined && input.runId === undefined) {
    throw new Error("history: fenced recordGroup requires runId");
  }
  if (input.runId === undefined) return undefined;
  const run = ctx.stmts.activeRunById.get(input.runId);
  if (
    run === undefined ||
    String(run.scan_id) !== input.scanId ||
    String(run.status) !== "running"
  ) {
    throw new Error("history: recordGroup runId must be an active run of this scan");
  }
  return typeof run.detector_id === "string" ? run.detector_id : undefined;
};

/** What one group emission did to the findings table. */
interface Emission {
  readonly tools: readonly OssTool[];
  readonly checkedSibling: OssTool | undefined;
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

const mergedGroupStreams = (ctx: FileWritesCtx, input: RecordFileInput) => {
  const base = fileState(ctx, {
    scanId: input.scanId,
    path: input.path,
    groupSha256: input.group.sha256,
  });
  const { tools, checkedSibling } = input.emission;
  const marks = groupOutcomes({ ...base, tools, checkedSibling }, input.group);
  return { prior: base.prior, ...marks };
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
  const { prior, streams, ossStates } = mergedGroupStreams(ctx, input);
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
  if (ossStates !== undefined) {
    ctx.stmts.setToolMarks.run(
      JSON.stringify(Object.fromEntries(ossStates)),
      input.scanId,
      input.path,
    );
  }
};

export interface RecordGroupInput {
  readonly scanId: string;
  readonly group: GroupCompleted;
  readonly owner: string | undefined;
  readonly runId: number | undefined;
}

// Probe once per content group, before the unsuccessful write invalidates keys.
const checkedSibling = (
  ctx: FileWritesCtx,
  { scanId, group }: RecordGroupInput,
  tools: readonly OssTool[],
): OssTool | undefined => {
  const mark = group.scan.perStream.get("oss");
  if (mark !== "error" && mark !== "skipped") return undefined;
  if (tools.length !== 1 || group.sha256 === "" || group.scan.group.skippedReason !== undefined) {
    return undefined;
  }
  const sibling = OSS_TOOLS.find((tool) => !tools.includes(tool));
  if (sibling === undefined) return undefined;
  const key = `oss:${sibling}`;
  const plain = resumeKey(group.scan.group, key);
  const scoped = resumeKey(group.scan.group, key, group.paths);
  return ctx.stmts.currentToolKey.get(scanId, plain, scoped, key) === undefined
    ? undefined
    : sibling;
};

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
  const { scanId, group, owner, runId } = input;
  ctx.lock.assertOwner(owner, scanId);
  // Existence is probed inside the write transaction, behind the
  // ownership check — a fenced-out caller learns only ownership loss,
  // never whether the scan id exists.
  const scan = ctx.requireScan(scanId);
  const key = assertActiveRun(ctx, { scanId, owner, runId });
  const tools = runId === undefined ? [] : runTools(scan, key);
  const superseded = supersedeCheckedStreams(ctx, scanId, group);
  insertFindings(ctx, { scanId, group, reveal: scan.reveal, runId });
  // "This emission flags this path": the re-attributed paths are
  // exactly what paths_json just stored — one set per group lets
  // every row decide coverage without re-reading the findings
  // table. See fileVerdictParts for the verdict precedence.
  const findingPaths = new Set(group.scan.findings.flatMap((f) => f.paths));
  recordGroupPaths(ctx, input, {
    findingPaths,
    superseded,
    tools,
    checkedSibling: checkedSibling(ctx, input, tools),
  });
  persistResumeKeys({ statements: ctx.stmts, scanId, group, runId, tools });
};
