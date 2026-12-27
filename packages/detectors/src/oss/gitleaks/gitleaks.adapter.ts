// Memoized repository scan: plaintext gitleaks reports stay in a private
// temporary directory, are normalized with masking, then removed.

import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { ScanDiagnostic } from "@codescan/core";
import { DEFAULT_MAX_FILE_BYTES } from "@codescan/core";

import type { GitleaksFileFinding } from "../gitleaks-report/gitleaks-report.js";
import { ambiguityNote, parseReportDetailed } from "../gitleaks-report/gitleaks-report.js";
import type { OssExecFileFn } from "../gitleaks-run/gitleaks-exec.js";
import { nodeExec } from "../gitleaks-run/gitleaks-exec.js";
import { runGitleaks } from "../gitleaks-run/gitleaks-run.js";
import { runExtras } from "../gitleaks-run/gitleaks-run-extras.js";
import type { ScanPaths } from "../gitleaks-stage/gitleaks-stage.adapter.js";
import {
  stageScanDir,
  stageTrackedGitleaksFiles,
} from "../gitleaks-stage/gitleaks-stage.adapter.js";
import { isArchiveName } from "../gitleaks-stage/gitleaks-stage-names.js";
import {
  cleanupDiagnostics,
  markLiveTempDir,
  sweepStaleTempDirs,
  TEMP_PREFIX,
  unmarkLiveTempDir,
} from "./gitleaks-tmp-sweep.js";

export type { GitleaksFileFinding } from "../gitleaks-report/gitleaks-report.js";
export type { OssExecFileFn } from "../gitleaks-run/gitleaks-exec.js";

const ERR_EXIT = "oss-gitleaks-exit";
const ERR_PARSE = "oss-gitleaks-report-parse";
const ERR_STAGING = "oss-gitleaks-staging";

export type OssGitleaksErrorCode =
  | "oss-gitleaks-spawn"
  | typeof ERR_EXIT
  | typeof ERR_PARSE
  | typeof ERR_STAGING
  // owned by gitleaks-stage.adapter.ts — temp dir inside the scanned tree
  | "oss-tmp-inside-tree";

interface GitleaksRunOptions {
  readonly repoRoot: string;
  readonly configToml: string;
  readonly markers?: readonly string[];
  /** Git-tracked paths (repo-relative POSIX) to stage and accept findings for. */
  readonly trackedPaths: ReadonlySet<string>;
  /** Read-phase size cap: tracked files at or under it are staged as
   * decoded UTF-8, larger ones stream raw (default DEFAULT_MAX_FILE_BYTES). */
  readonly maxFileBytes?: number;
  /** Limit of the plain run, and of the fallback run (default 120 s). */
  readonly timeoutMs?: number;
  /** Limit of the first, archive-unpacking run (default 60 s); a test seam. */
  readonly archiveTimeoutMs?: number;
  /** `ulimit -f` blocks of the archive run (default 196608); a test seam. */
  readonly archiveFileLimitBlocks?: number;
  readonly exec?: OssExecFileFn;
  /** Temp-file directory; default os.tmpdir. Tests inject their own. */
  readonly tmpDir?: string;
  /** Scan-stop signal — terminates a running gitleaks process. */
  readonly signal?: AbortSignal;
  /** Resolved absolute binary path — the detector pins it after
   * realpath+sha256 so the spawned file is the attested one. Default is
   * the bare "gitleaks" name (PATH lookup at exec time). */
  readonly binaryPath?: string;
}

export type GitleaksRunResult =
  | {
      readonly ok: true;
      /** repo-relative path → findings of that file. */
      readonly byFile: ReadonlyMap<string, readonly GitleaksFileFinding[]>;
      /** The archive run failed and the plain rerun answered instead. */
      readonly archiveFallback?: boolean;
      /** Tracked paths whose content a log line left unscanned. */
      readonly incompletePaths?: ReadonlySet<string>;
      /** Non-fatal notes (e.g. oss-gitleaks-cleanup) — the scan itself
       * succeeded; present only when there is something to say. */
      readonly diagnostics?: readonly ScanDiagnostic[];
    }
  | {
      readonly ok: false;
      readonly code: OssGitleaksErrorCode;
      /** Present only when temp-dir removal ALSO failed — the primary
       * code stands; this is a trace, not a mask. */
      readonly diagnostics?: readonly ScanDiagnostic[];
    };

const TEMP_FILE_MODE = 0o600;

const writeCorpToml = (
  configPath: string,
  configToml: string,
): OssGitleaksErrorCode | undefined => {
  try {
    writeFileSync(configPath, configToml, { mode: TEMP_FILE_MODE });
    return undefined;
  } catch {
    return ERR_STAGING;
  }
};

/** Report stage: chmod 0600 on the plaintext report (gitleaks writes it
 * under the process umask ~0644), then read+parse. Any failure is the
 * report-parse code — distinct from staging and from the exit code. */
const readReport = (
  { reportPath, scanRoot, stagedNames }: Extract<PreparedScan, { ok: true }>,
  markers?: readonly string[],
): GitleaksRunResult => {
  try {
    chmodSync(reportPath, TEMP_FILE_MODE);
    const parsed = parseReportDetailed({
      reportPath,
      scanRoot,
      stagedPaths: new Set(stagedNames.keys()),
      trackedOf: stagedNames,
      ...(markers === undefined ? {} : { markers }),
    });
    return { ok: true, byFile: parsed.byFile, ...ambiguityNote(parsed.ambiguous.length) };
  } catch {
    return { ok: false, code: ERR_PARSE };
  }
};

type PreparedScan =
  | (ScanPaths & {
      readonly ok: true;
      /** Staged leaf name → tracked path. */
      readonly stagedNames: ReadonlyMap<string, string>;
      readonly collisions: number;
    })
  | { readonly ok: false; readonly code: OssGitleaksErrorCode };

/** Everything up to the exec call: staging dir, tracked-file copy,
 * corp-TOML write — each failure is its typed staging code. */
const prepareScan = async (dir: string, options: GitleaksRunOptions): Promise<PreparedScan> => {
  const staged = stageScanDir(dir, options.repoRoot);
  if (!staged.ok) {
    return { ok: false, code: staged.code };
  }
  const staging = await stageTrackedGitleaksFiles({
    repoRoot: staged.repoRoot,
    scanRoot: staged.paths.treeRoot,
    trackedPaths: options.trackedPaths,
    maxFileBytes: options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES,
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  }).catch(() => undefined);
  if (staging === undefined) {
    // Aborted mid-copy lands here too — upstream turns any failure under
    // an aborted signal into skipped, so the truthful code is staging.
    return { ok: false, code: ERR_STAGING };
  }
  const configError = writeCorpToml(staged.paths.configPath, options.configToml);
  if (configError !== undefined) {
    return { ok: false, code: configError };
  }
  return {
    ok: true,
    stagedNames: staging.stagedToTracked,
    collisions: staging.collisions.length,
    ...staged.paths,
  };
};

const scanInDir = async (
  dir: string,
  exec: OssExecFileFn,
  options: GitleaksRunOptions,
): Promise<GitleaksRunResult> => {
  const prepared = await prepareScan(dir, options);
  if (!prepared.ok) {
    return { ok: false, code: prepared.code };
  }
  const { scanRoot, configPath, reportPath, unpackPath } = prepared;
  const stagedPaths = new Set(prepared.stagedNames.keys());
  const run = await runGitleaks({
    ...options,
    exec,
    scanRoot,
    configPath,
    reportPath,
    unpackPath,
    archives: [...stagedPaths].some(isArchiveName),
  });
  if (!run.ok) {
    return { ok: false, code: run.code };
  }
  const report = readReport(prepared, options.markers);
  return report.ok ? { ...report, ...runExtras({ report, run, prepared, stagedPaths }) } : report;
};

const makeTempDir = (tmpDir: string | undefined): string | undefined => {
  try {
    // The PID tells a concurrent sweeper in another process this dir is alive.
    return mkdtempSync(join(tmpDir ?? tmpdir(), `${TEMP_PREFIX}${String(process.pid)}-`));
  } catch {
    // mkdtemp itself is staging: ENOSPC/EPERM/ENOTDIR on TMPDIR.
    return undefined;
  }
};

/** Temp-dir removal is best-effort: a failure reports via the return
 * value, never by throwing over the primary outcome. */
const removeTempDir = (dir: string): boolean => {
  try {
    rmSync(dir, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
};

/**
 * Runs `gitleaks dir` on a private copy of tracked regular files. Returns
 * findings grouped by repo-relative path. Errors are typed codes — nothing
 * is thrown outward. A temp-dir removal failure never masks the result:
 * it travels as an oss-gitleaks-cleanup diagnostic on whatever result the
 * scan itself produced.
 */
export const runGitleaksScan = async (options: GitleaksRunOptions): Promise<GitleaksRunResult> => {
  const exec = options.exec ?? nodeExec;
  // Before our own dir exists: clears plaintext left by killed earlier runs.
  const staleFailed = sweepStaleTempDirs(options.tmpDir ?? tmpdir());
  const dir = makeTempDir(options.tmpDir);
  if (dir === undefined) {
    return { ok: false, code: ERR_STAGING };
  }
  markLiveTempDir(dir);
  // Every stage is individually guarded; the catch is a structural net so
  // a future unguarded path still yields a typed result — and removal
  // below is unconditional, so plaintext never outlives the call.
  const result = await scanInDir(dir, exec, options).catch((): GitleaksRunResult => ({
    ok: false,
    code: ERR_EXIT,
  }));
  const removed = removeTempDir(dir);
  unmarkLiveTempDir(dir);
  const notes = [...(result.diagnostics ?? []), ...cleanupDiagnostics(removed, staleFailed)];
  return notes.length === 0 ? result : { ...result, diagnostics: notes };
};
