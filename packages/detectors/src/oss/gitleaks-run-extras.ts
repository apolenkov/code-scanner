// What a successful gitleaks run adds to its report: archive fallback, the
// archives the depth limit left unscanned, and the run diagnostics.

import type { ScanDiagnostic } from "@codescan/core";

import type { DepthSkip, ErrSkip } from "./gitleaks-depth.js";
import {
  incompleteArchivesFromDepth,
  incompletePathsFromErr,
} from "./gitleaks-depth.js";

const DIAG_COLLISION = "oss-gitleaks-stage-collision";

interface StagedScanInfo {
  readonly scanRoot: string;
  readonly stagedNames: ReadonlyMap<string, string>;
  readonly collisions: number;
}

interface ReportInfo {
  readonly diagnostics?: readonly ScanDiagnostic[];
}

interface RunInfo {
  readonly archiveFallback?: boolean;
  readonly depthSkipped?: DepthSkip;
  readonly errSkipped?: ErrSkip;
  readonly diagnostics?: readonly ScanDiagnostic[];
}

export interface RunExtras {
  readonly archiveFallback?: true;
  readonly incompletePaths?: ReadonlySet<string>;
  readonly diagnostics?: readonly ScanDiagnostic[];
}

const collisionNote = (count: number): readonly ScanDiagnostic[] =>
  count > 0
    ? [
        {
          code: DIAG_COLLISION,
          message: `${String(count)} tracked path(s) collide on this filesystem and were not scanned by gitleaks`,
        },
      ]
    : [];

/** Fields a successful report/run pair adds to the run result. */
export const runExtras = (
  report: ReportInfo,
  run: RunInfo,
  prepared: StagedScanInfo,
  stagedPaths: ReadonlySet<string>,
): RunExtras => {
  const incomplete = new Set<string>([
    ...(run.depthSkipped === undefined
      ? []
      : incompleteArchivesFromDepth(
          run.depthSkipped,
          prepared.scanRoot,
          stagedPaths,
          prepared.stagedNames,
        )),
    ...(run.errSkipped === undefined
      ? []
      : incompletePathsFromErr(
          run.errSkipped,
          prepared.scanRoot,
          stagedPaths,
          prepared.stagedNames,
        )),
  ]);
  const notes = [
    ...(report.diagnostics ?? []),
    ...(run.diagnostics ?? []),
    ...collisionNote(prepared.collisions),
  ];
  return {
    ...(run.archiveFallback === true ? { archiveFallback: true } : {}),
    ...(incomplete.size === 0 ? {} : { incompletePaths: incomplete }),
    ...(notes.length === 0 ? {} : { diagnostics: notes }),
  };
};
