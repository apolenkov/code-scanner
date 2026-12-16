// The gitleaks process run: arguments, the archive-depth attempt and its
// fallback. Split from gitleaks.adapter.ts to keep that file within
// max-lines — the adapter owns staging/cleanup, this file owns the spawn.
//
// gitleaks unpacks archives (`--max-archive-depth`), but has no limit on the
// unpacked size: a ~400 KB zip of zeros keeps it busy for minutes. So the
// first run gets a hard time limit of ours (gitleaks' own `--timeout` stops
// quietly with exit 0 and "no leaks found" — an incomplete scan that looks
// clean), and a run that fails is repeated over the same staged tree
// without archive unpacking, so a planted bomb cannot zero the base coverage.

import { mkdirSync, rmSync } from "node:fs";

import type { ScanDiagnostic } from "@codescan/core";
import { safeChildEnv } from "@codescan/core";

import type { DepthSkip, ErrSkip } from "../corp-toml/gitleaks-depth.js";
import { parseDepthSkipped, parseErrSkipped, stripAnsi } from "../corp-toml/gitleaks-depth.js";
import type { OssExecFileFn } from "./gitleaks-exec.js";
import { DEFAULT_TIMEOUT_MS, GITLEAKS_BIN } from "./gitleaks-exec.js";

const DIAG_INCOMPLETE = "oss-gitleaks-incomplete";
/** Nested archives opened by gitleaks: zip-in-zip, tar.gz holding a zip. */
const ARCHIVE_DEPTH = 2;
/** Hard limit of the archive-unpacking run (ms). */
const ARCHIVE_TIMEOUT_MS = 60_000;
/** gitleaks copies a nested archive into TMPDIR with no size limit (the copy
 * is the size of the inner archive, so a tiny tar.gz can hold a gigabyte zip).
 * The archive run therefore starts under `ulimit -f` (RLIMIT_FSIZE), and the
 * write that crosses it fails with EFBIG: gitleaks logs an ERR line, skips
 * that archive and exits 0 — no signal, no error code, only the log shows it.
 * Checked on gitleaks 8.30.1. Nested copies are deleted right after use, but
 * gitleaks works on up to 40 files at once (its detect semgroup, no flag to
 * lower it), each with at most one live copy of up to the limit: the disk peak
 * is up to 40 x the limit, not a couple of copies. */
const ERR_REASON = "a nested archive could not be unpacked (size limit or read error)";
const COPY_FAILED_REASON = "a nested archive exceeded the unpack size limit; it was not scanned";
/** `ulimit -f` counts 512-byte blocks in dash, busybox ash and bash in POSIX
 * mode (as `sh`), 1024-byte ones in bash 3.2 (macOS `sh`): the same number is
 * 96..192 MiB, above the 64 MiB report limit in both, which the same process
 * must still be able to write. */
const FILE_SIZE_LIMIT_BLOCKS = 196_608;
const SHELL = "/bin/sh";

const EXIT_CODE_OK = "0";
/** execFile's error code when the output passed maxBuffer. */
const MAXBUFFER_CODE = "ERR_CHILD_PROCESS_STDIO_MAXBUFFER";
const UNPACK_DIR_MODE = 0o700;
const KIB = 1024;
const MIB = KIB * KIB;
const MAX_BUFFER_MIB = 16;
/** execFile output cap — findings go to report.json, not the pipe. */
const GITLEAKS_MAX_BUFFER = MAX_BUFFER_MIB * MIB;
const MS_PER_SECOND = 1000;

export interface GitleaksInvocation {
  readonly exec: OssExecFileFn;
  readonly binaryPath?: string;
  readonly scanRoot: string;
  readonly configPath: string;
  readonly reportPath: string;
  /** TMPDIR of the child — gitleaks unpacks archives there. */
  readonly unpackPath: string;
  /** Limit of the plain run (default DEFAULT_TIMEOUT_MS). */
  readonly timeoutMs?: number;
  /** Limit of the archive run (default ARCHIVE_TIMEOUT_MS). */
  readonly archiveTimeoutMs?: number;
  /** False when no staged name looks like an archive: the archive run
   * would only add a 60 s limit and a false "incomplete" (default true). */
  readonly archives?: boolean;
  /** `ulimit -f` of the archive run (default FILE_SIZE_LIMIT_BLOCKS); a test seam. */
  readonly archiveFileLimitBlocks?: number;
  readonly signal?: AbortSignal;
}

export type GitleaksRunOutcome =
  | {
      readonly ok: true;
      /** The archive run failed and the plain rerun answered instead. */
      readonly archiveFallback?: boolean;
      /** Paths from depth-exceeded log lines, for per-archive reporting. */
      readonly depthSkipped?: DepthSkip;
      /** Paths from ERR log lines, for per-file reporting. */
      readonly errSkipped?: ErrSkip;
      readonly diagnostics?: readonly ScanDiagnostic[];
    }
  | {
      readonly ok: false;
      readonly code: "oss-gitleaks-spawn" | "oss-gitleaks-exit";
    };

type FailureKind = "timeout" | "output" | "other";

type Attempt =
  | { readonly ok: true; readonly log: string }
  | {
      readonly ok: false;
      readonly code: "oss-gitleaks-spawn" | "oss-gitleaks-exit";
      readonly kind: FailureKind;
    };

const failureKind = (code: unknown, killed: unknown): FailureKind => {
  if (code === MAXBUFFER_CODE) return "output";
  return killed === true ? "timeout" : "other";
};

const failureOf = (error: unknown, viaShell: boolean): Attempt => {
  const fields = (typeof error === "object" ? error : null) as {
    code?: unknown;
    killed?: unknown;
  } | null;
  const code = fields?.code;
  return {
    ok: false,
    // Through sh, ENOENT can only be sh itself (a missing gitleaks is exit
    // 127 there): an ordinary failure of the archive run, not "no gitleaks".
    code: code === "ENOENT" && !viaShell ? "oss-gitleaks-spawn" : "oss-gitleaks-exit",
    kind: failureKind(code, fields?.killed),
  };
};

const gitleaksArgs = (run: GitleaksInvocation, archiveDepth: number): string[] => [
  "dir",
  ".",
  "--config",
  run.configPath,
  "--report-format",
  "json",
  "--report-path",
  run.reportPath,
  "--exit-code",
  EXIT_CODE_OK,
  "--redact=0",
  // The audited repo must not silence its own findings inline.
  "--ignore-gitleaks-allow",
  ...(archiveDepth > 0 ? ["--max-archive-depth", String(archiveDepth)] : []),
];

/** The archive run goes through a fixed `sh -c` script (the binary and its
 * arguments are positional parameters, never parsed): `exec` keeps the pid,
 * so a timeout's SIGKILL reaches gitleaks itself. `&&`: if the limit cannot
 * be set the run fails and falls back instead of running unlimited. */
const command = (run: GitleaksInvocation, archiveDepth: number): readonly [string, string[]] => {
  const binary = run.binaryPath ?? GITLEAKS_BIN;
  const args = gitleaksArgs(run, archiveDepth);
  if (archiveDepth === 0) return [binary, args];
  const blocks = run.archiveFileLimitBlocks ?? FILE_SIZE_LIMIT_BLOCKS;
  if (!Number.isSafeInteger(blocks) || blocks <= 0) {
    throw new RangeError("archive file size limit must be a positive integer");
  }
  return [SHELL, ["-c", `ulimit -f ${String(blocks)} && exec "$@"`, "sh", binary, ...args]];
};

const attempt = async (
  run: GitleaksInvocation,
  archiveDepth: number,
  timeout: number,
): Promise<Attempt> => {
  try {
    const [file, args] = command(run, archiveDepth);
    const output = await run.exec(file, args, {
      cwd: run.scanRoot,
      timeout,
      env: { ...safeChildEnv(), TMPDIR: run.unpackPath },
      // execFile's stdout/stderr cap: the report goes to a file,
      // so output past the cap is a malfunction, not data.
      maxBuffer: GITLEAKS_MAX_BUFFER,
      ...(run.signal === undefined ? {} : { signal: run.signal }),
    });
    return { ok: true, log: `${output.stdout}\n${output.stderr}` };
  } catch (error) {
    return failureOf(error, archiveDepth > 0);
  }
};

const incomplete = (reason: string): readonly ScanDiagnostic[] => [
  { code: DIAG_INCOMPLETE, message: reason },
];

const errorNotes = (err: ErrSkip | undefined): readonly ScanDiagnostic[] => {
  if (err === undefined) return [];
  return incomplete(err.copyFailed ? COPY_FAILED_REASON : ERR_REASON);
};

/** What the log of a successful run says was left unscanned. */
const logNotes = (
  depth: DepthSkip | undefined,
  err: ErrSkip | undefined,
): readonly ScanDiagnostic[] => [
  ...errorNotes(err),
  ...(depth === undefined
    ? []
    : incomplete(`archive deeper than ${String(ARCHIVE_DEPTH)} not scanned`)),
];

/** Clears what the killed run left: its partial report and unpacked archives. */
const resetWorkspace = (run: GitleaksInvocation): void => {
  rmSync(run.reportPath, { force: true });
  rmSync(run.unpackPath, { recursive: true, force: true });
  mkdirSync(run.unpackPath, { mode: UNPACK_DIR_MODE });
};

const fallbackReason = (kind: FailureKind, archiveTimeoutMs: number): string => {
  if (kind === "timeout") {
    const seconds = String(Math.round(archiveTimeoutMs / MS_PER_SECOND));
    return `archive scan exceeded ${seconds} s; archives were not opened`;
  }
  if (kind === "output") {
    return "archive scan output exceeded the buffer; archives were not opened";
  }
  return "archive scan failed; archives were not opened";
};

const withNotes = (log: string): GitleaksRunOutcome => {
  const plain = stripAnsi(log);
  const depthSkipped = parseDepthSkipped(plain);
  const errSkipped = parseErrSkipped(plain);
  const notes = logNotes(depthSkipped, errSkipped);
  return {
    ok: true,
    ...(notes.length === 0 ? {} : { diagnostics: notes }),
    ...(depthSkipped === undefined ? {} : { depthSkipped }),
    ...(errSkipped === undefined ? {} : { errSkipped }),
  };
};

const runPlain = async (run: GitleaksInvocation, timeout: number): Promise<GitleaksRunOutcome> => {
  const only = await attempt(run, 0, timeout);
  return only.ok ? withNotes(only.log) : { ok: false, code: only.code };
};

const runArchive = async (
  run: GitleaksInvocation,
  archiveTimeout: number,
  plainTimeout: number,
): Promise<GitleaksRunOutcome> => {
  const first = await attempt(run, ARCHIVE_DEPTH, archiveTimeout);
  if (first.ok) return withNotes(first.log);
  if (run.signal?.aborted === true) {
    return { ok: false, code: first.code };
  }
  resetWorkspace(run);
  const plain = await attempt(run, 0, plainTimeout);
  return plain.ok
    ? {
        ok: true,
        archiveFallback: true,
        diagnostics: incomplete(fallbackReason(first.kind, archiveTimeout)),
      }
    : { ok: false, code: plain.code };
};

export const runGitleaks = async (run: GitleaksInvocation): Promise<GitleaksRunOutcome> => {
  const plainTimeout = run.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (run.archives === false) {
    return runPlain(run, plainTimeout);
  }
  return runArchive(run, run.archiveTimeoutMs ?? ARCHIVE_TIMEOUT_MS, plainTimeout);
};
