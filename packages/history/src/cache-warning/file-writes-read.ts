import type { DetectorId, FileVerdict } from "@codescan/core";

import { fileVerdictParts } from "../history-contract/history-rows.js";
import type { GroupStreamStatus, HistoryFileRow } from "../history-contract/history-store.js";
import type { FileWritesCtx } from "./file-writes-context.js";
import { fileState, storedFlagged } from "./file-writes-context.js";

export interface ReadFileInput {
  readonly scanId: string;
  readonly nonPiStreams: readonly DetectorId[];
  readonly file: FileVerdict;
}

const readFileStreams = (
  ctx: FileWritesCtx,
  input: ReadFileInput,
): { prior: HistoryFileRow | undefined; streams: Map<DetectorId, GroupStreamStatus> } => {
  const { prior, streams } = fileState(ctx, {
    scanId: input.scanId,
    path: input.file.path,
  });
  const updates = [
    ...input.nonPiStreams.map((id) => [id, "skipped"] as const),
    ...(input.file.piReason === "file-excluded" ? ([["pi", "skipped"]] as const) : []),
  ];
  return { prior, streams: new Map([...streams.entries(), ...updates]) };
};

const readFilePi = (
  file: FileVerdict,
  prior: HistoryFileRow | undefined,
): Pick<FileVerdict, "piStatus" | "piReason" | "piSelectionReason"> =>
  (file.piStatus === undefined ? prior : file) ?? {};

interface ReadFileFlaggedInput {
  readonly scanId: string;
  readonly file: FileVerdict;
  readonly prior: HistoryFileRow | undefined;
  readonly sha256: string;
}

const readFileFlagged = (ctx: FileWritesCtx, input: ReadFileFlaggedInput): boolean =>
  input.file.verdict === "flagged" ||
  input.prior?.verdict === "flagged" ||
  (input.prior?.verdict === "error" &&
    storedFlagged(ctx, {
      scanId: input.scanId,
      path: input.file.path,
      sha256: input.sha256,
    }));

interface ReadFileVerdictInput extends ReadFileInput {
  readonly prior: HistoryFileRow | undefined;
  readonly streams: ReadonlyMap<DetectorId, GroupStreamStatus>;
}

const readFileVerdict = (ctx: FileWritesCtx, input: ReadFileVerdictInput) => {
  const pi = readFilePi(input.file, input.prior);
  const sha256 = input.prior?.sha256 ?? "";
  const flagged = readFileFlagged(ctx, {
    scanId: input.scanId,
    file: input.file,
    prior: input.prior,
    sha256,
  });
  const parts = fileVerdictParts({
    freshErrorCode: input.file.verdict === "error" ? input.file.code : undefined,
    freshSkipReason: input.file.verdict === "skipped" ? input.file.reason : undefined,
    streams: input.streams,
    flagged,
    priorErrorCode: input.prior?.errorCode,
    piStatus: pi.piStatus,
  });
  return { ...parts, pi, sha256 };
};

/** One read-phase row: the verdict comes from the read result itself,
 * not from a group emission. The file never reached detection.
 * Stored findings under the row's kept sha still win; an error verdict
 * keeps its typed code; the sha256 the row already had is preserved
 * (the file was not read this run). */
export const recordReadFile = (ctx: FileWritesCtx, input: ReadFileInput): void => {
  const { prior, streams } = readFileStreams(ctx, input);
  const { verdict, skipReason, errorCode, pi, sha256 } = readFileVerdict(ctx, {
    ...input,
    prior,
    streams,
  });
  ctx.stmts.upsertFile.run(
    input.scanId,
    input.file.path,
    sha256,
    verdict,
    skipReason ?? null,
    errorCode ?? null,
    JSON.stringify(Object.fromEntries(streams)),
    pi.piStatus ?? null,
    pi.piReason ?? null,
    pi.piSelectionReason ?? null,
  );
};
