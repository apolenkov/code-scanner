// OSS detector (spec detector-oss-rules): gitleaks owns
// credential-secret/internal-domain/confidentiality-marker (one `dir`
// run per repository, lazily memoized), the FIO regex in worker_threads
// owns person-name. `tools` selects the subset (default both): fio-only
// never resolves, reads or spawns the gitleaks binary; gitleaks-only
// never creates the FIO pool. scan() never throws — errors surface as
// DetectorResult.error.
//
// Binary identity: with gitleaks active the
// binary is PATH-resolved once at construction, realpath'ed and SHA-256'd
// — scans spawn that absolute path, so a mid-run PATH change cannot drift
// the lookup under a stale name. The digest is encoded in
// detector.version ("oss@0.5.1+gl:<hex>", "+gl:missing" when unresolved)
// and flows into finding detectorVersion, the cache key and the resume
// fingerprint.

import type { Detector, DetectorInput, DetectorResult } from "@codescan/core";
import { INTERNAL_DOMAIN_SEED } from "@codescan/core";

import { buildGitleaksConfig, DEFAULT_MARKERS } from "./corp-toml.js";
import type { FioPool, FioPoolData } from "./fio-pool.js";
import { createFioPool, defaultWorkerCount } from "./fio-pool.js";
import {
  FIO_PATTERNS,
  FIO_STOPLIST,
  rosterKeysOf,
  scanTextForNames,
} from "./fio-rules.js";
import type { GitleaksRunResult, OssExecFileFn } from "./gitleaks.adapter.js";
import { runGitleaksScan } from "./gitleaks.adapter.js";
import type { GitleaksBinary, GitleaksBinaryDeps } from "./gitleaks-binary.js";
import { resolveGitleaksBinary } from "./gitleaks-binary.js";
import { isArchiveName, stagedName } from "./gitleaks-stage-names.js";
import type { FioOutcome } from "./oss-findings.js";
import { mergeFindings } from "./oss-findings.js";
import type { OssTool } from "./oss-tools.js";
import { resolveOssTools } from "./oss-tools.js";

/** Bumped because what gitleaks sees changed (0.2.0: the staged text; 0.3.0:
 * archives unpacked to depth 2 and renamed containers/binaries; 0.5.0: the
 * findings of every path of identical files count): cached results computed
 * before must be re-checked. 0.5.1: yarn.lock staged under a text name. */
export const OSS_DETECTOR_VERSION = "oss@0.5.1";

/** Per-file FIO deadline — a task over it is aborted (Tinypool
 * terminates the worker) and the file reports `oss-fio-timeout`
 * instead of hanging the stream. */
export const DEFAULT_FIO_TASK_TIMEOUT_MS = 30_000;

export interface OssDetectorOptions {
  /** Root of the scanned git repository (abs). */
  readonly repoRoot: string;
  /** Git-tracked paths (repo-relative POSIX) staged and accepted by gitleaks. */
  readonly trackedPaths: ReadonlySet<string>;
  /** Read-phase size cap (`--max-file-bytes`): files at or under it are
   * staged for gitleaks as decoded UTF-8 — the text every other stream
   * sees — larger ones as raw bytes (default DEFAULT_MAX_FILE_BYTES). */
  readonly maxFileBytes?: number;
  /** Internal domains for corp-TOML (default INTERNAL_DOMAIN_SEED). */
  readonly domains?: readonly string[];
  /** Confidentiality markers (default DEFAULT_MARKERS). */
  readonly markers?: readonly string[];
  /** FIO roster (--names-file): raw "Surname Name Patronymic" lines. */
  readonly roster?: readonly string[];
  /** FIO worker-pool size (default min(cores-1,4)); 0 → in-process. */
  readonly workerCount?: number;
  /** Per-task FIO deadline in ms (default DEFAULT_FIO_TASK_TIMEOUT_MS);
   * 0 disables the per-task deadline. */
  readonly fioTaskTimeoutMs?: number;
  /** Subset of oss engines to run (default both). "fio"-only never
   * resolves, reads or spawns the gitleaks binary; an empty or unknown
   * selection throws — a silent no-op detector is a defect. */
  readonly tools?: readonly OssTool[];
  /** Test seam: fs deps for the gitleaks identity probe — injected spies
   * make "zero binary access" (fio-only) observable. */
  readonly binaryDeps?: GitleaksBinaryDeps;
  /** Test seam: pool factory — worker termination/respawn is Tinypool's. */
  readonly createPool?: (size: number, data: FioPoolData) => FioPool;
  readonly exec?: OssExecFileFn;
  readonly tmpDir?: string;
  readonly gitleaksTimeoutMs?: number;
}

export interface OssDetector extends Detector {
  /** Releases the worker pool — call at the end of a run. */
  readonly close: () => Promise<void>;
}

interface GitleaksLazy {
  current: Promise<GitleaksRunResult> | null;
}

/** Re-reads the flag after an await — TS narrows the readonly `aborted`
 * to `false` past the early return, which would erase a mid-scan stop. */
const isAborted = (signal: AbortSignal): boolean => signal.aborted;

const runGitleaksLazy = (
  lazy: GitleaksLazy,
  options: OssDetectorOptions,
  binary: GitleaksBinary | undefined,
  signal: AbortSignal,
): Promise<GitleaksRunResult> => {
  // A binary that failed identity resolution is never spawned — the exec
  // could only reproduce the same ENOENT, so the run reports the typed
  // spawn error directly (the allowlisted code persists unchanged).
  lazy.current ??=
    binary === undefined
      ? Promise.resolve<GitleaksRunResult>({
          ok: false,
          code: "oss-gitleaks-spawn",
        })
      : // The repo-side run is memoized across files — the first dispatch's
        // signal owns it; a stop aborts the in-flight process for every caller.
        runGitleaksScan({
          repoRoot: options.repoRoot,
          configToml: buildGitleaksConfig(
            options.domains ?? INTERNAL_DOMAIN_SEED,
            options.markers ?? DEFAULT_MARKERS,
          ),
          trackedPaths: options.trackedPaths,
          binaryPath: binary.path,
          signal,
          ...(options.maxFileBytes === undefined
            ? {}
            : { maxFileBytes: options.maxFileBytes }),
          ...(options.exec === undefined ? {} : { exec: options.exec }),
          ...(options.tmpDir === undefined ? {} : { tmpDir: options.tmpDir }),
          ...(options.gitleaksTimeoutMs === undefined
            ? {}
            : { timeoutMs: options.gitleaksTimeoutMs }),
        });
  return lazy.current;
};

/** A deselected engine resolves to an empty success — shared immutable
 * promises instead of a per-file allocation. */
const GITLEAKS_DISABLED: Promise<GitleaksRunResult> = Promise.resolve({
  ok: true,
  byFile: new Map(),
});
const FIO_DISABLED: Promise<FioOutcome> = Promise.resolve({
  ok: true,
  matches: [],
});

interface FioRunner {
  readonly scan: (text: string, signal: AbortSignal) => Promise<FioOutcome>;
  readonly close: () => Promise<void>;
}

/** One pooled FIO task under a per-file deadline on top of the run
 * signal: a hung regex worker is terminated and the task rejects — the
 * pool respawns the worker and the file surfaces a bounded diagnostic
 * instead of stalling. */
const scanViaPool = (
  pool: () => FioPool,
  taskTimeoutMs: number,
  text: string,
  signal: AbortSignal,
): Promise<FioOutcome> => {
  const taskSignal =
    taskTimeoutMs <= 0
      ? signal
      : AbortSignal.any([signal, AbortSignal.timeout(taskTimeoutMs)]);
  return pool()
    .scan(text, taskSignal)
    .then(
      (matches): FioOutcome => ({ ok: true, matches }),
      (): FioOutcome => ({
        ok: false,
        // The composed signal has two sources; a task-only abort is the
        // deadline (timeout), anything else is a worker fault. A parent
        // abort is classified by the caller — it can also surface via
        // the memoized gitleaks promise.
        failure: taskSignal.aborted ? "timeout" : "worker",
      }),
    );
};

/** The FIO side of the detector: roster precompile plus the lazy
 * Tinypool. `workerCount:0` scans in-process (tests/debug) and never
 * touches the pool; close() terminates the workers at the end of a run. */
const createFioRunner = (options: OssDetectorOptions): FioRunner => {
  const workerCount = options.workerCount ?? defaultWorkerCount();
  const rosterKeys = new Set(
    (options.roster ?? []).flatMap((entry) => rosterKeysOf(entry)),
  );
  const poolData: FioPoolData = {
    patterns: FIO_PATTERNS,
    stoplist: FIO_STOPLIST,
    rosterKeys: [...rosterKeys],
  };
  const taskTimeoutMs = options.fioTaskTimeoutMs ?? DEFAULT_FIO_TASK_TIMEOUT_MS;
  const makePool = options.createPool ?? createFioPool;
  let started: FioPool | null = null;
  const pool = (): FioPool => {
    started ??= makePool(Math.max(1, workerCount), poolData);
    return started;
  };
  return {
    scan: (text, signal) =>
      workerCount === 0
        ? Promise.resolve({
            ok: true,
            matches: scanTextForNames(text, { rosterKeys }),
          })
        : scanViaPool(pool, taskTimeoutMs, text, signal),
    close: async () => {
      if (started !== null) {
        await started.close();
      }
    },
  };
};

interface OssScanDeps {
  readonly options: OssDetectorOptions;
  readonly gitleaks: GitleaksLazy;
  readonly binary: GitleaksBinary | undefined;
  readonly useGitleaks: boolean;
  readonly useFio: boolean;
  readonly fio: FioRunner;
  readonly version: string;
}

const SCAN_ABORTED = "oss-scan-aborted";
const INCOMPLETE = "oss-gitleaks-incomplete";

/** Zip containers (.jar, .docx) become archives only in the staged copy. */
const isStagedArchive = (path: string): boolean =>
  isArchiveName(stagedName(path, undefined));

/** Engine halves → one detector result. A failed engine makes it an error
 * with that engine's code, and what the other one found travels with it
 * (spec detector-oss-rules); gitleaks wins when both failed. Gitleaks notes
 * (e.g. oss-gitleaks-cleanup) are never swallowed — the pipeline allowlists
 * the codes and generates the messages. The incomplete note belongs only to
 * the paths a log line named; other files keep their own verdict and notes. */
const engineResult = (
  gitleaksResult: GitleaksRunResult,
  fioResult: FioOutcome,
  paths: readonly string[],
  version: string,
): DetectorResult => {
  const findings = mergeFindings(gitleaksResult, fioResult, paths, version);
  const diagnostics = gitleaksResult.diagnostics ?? [];
  const incompleteNotes = diagnostics.filter(({ code }) => code === INCOMPLETE);
  const otherNotes = diagnostics.filter(({ code }) => code !== INCOMPLETE);
  const notesFor = (incomplete: boolean) => {
    const notes = incomplete ? [...incompleteNotes, ...otherNotes] : otherNotes;
    return notes.length === 0 ? {} : { diagnostics: notes };
  };
  const failed = (code: string, incomplete = false): DetectorResult => ({
    status: "error",
    code,
    ...(findings.length === 0 ? {} : { findings }),
    ...notesFor(incomplete),
  });
  if (!gitleaksResult.ok) return failed(gitleaksResult.code);
  // The fallback run left archives packed; an ERR or depth line leaves the
  // path it names unscanned.
  const incomplete =
    (gitleaksResult.archiveFallback === true && paths.some(isStagedArchive)) ||
    paths.some((path) => gitleaksResult.incompletePaths?.has(path) === true);
  if (incomplete) return failed(INCOMPLETE, true);
  if (!fioResult.ok) {
    return failed(
      fioResult.failure === "timeout" ? "oss-fio-timeout" : "oss-fio-worker",
    );
  }
  return { status: "ok", findings, ...notesFor(false) };
};

/** Per-file scan. gitleaks runs repo-side — it still covers files the
 * read pipeline skipped (oversized/binary/undecodable); fio inspects
 * decoded text only. A stopped run must not spawn work or produce error
 * verdicts — skipped is never persisted, the group is re-checked on
 * resume. */
const scanFile = async (
  input: DetectorInput,
  deps: OssScanDeps,
): Promise<DetectorResult> => {
  const paths = input.paths ?? [input.item.path];
  if (input.signal.aborted) {
    return { status: "skipped", reason: SCAN_ABORTED };
  }
  const [gitleaksResult, fioResult] = await Promise.all([
    deps.useGitleaks
      ? runGitleaksLazy(deps.gitleaks, deps.options, deps.binary, input.signal)
      : GITLEAKS_DISABLED,
    // Path-only items have no decoded text — FIO regex has nothing
    // to chew on; gitleaks attribution is what matters here.
    deps.useFio && input.item.text !== ""
      ? deps.fio.scan(input.item.text, input.signal)
      : FIO_DISABLED,
  ]);
  // A stopped run must not produce error verdicts: whichever branch the
  // abort surfaced through (in-flight gitleaks or a pool task), the
  // group was not checked — skipped, it is re-checked on resume.
  if (isAborted(input.signal) && (!gitleaksResult.ok || !fioResult.ok)) {
    const findings = mergeFindings(
      gitleaksResult,
      fioResult,
      paths,
      deps.version,
    );
    return findings.length === 0
      ? { status: "skipped", reason: SCAN_ABORTED }
      : { status: "error", code: SCAN_ABORTED, findings };
  }
  return engineResult(gitleaksResult, fioResult, paths, deps.version);
};

/**
 * Creates the oss detector. `workerCount:0` — in-process FIO
 * (tests/debug); otherwise a worker_threads pool. close() is mandatory
 * at the end (terminates workers).
 */
export const createOssDetector = (options: OssDetectorOptions): OssDetector => {
  const tools = resolveOssTools(options.tools);
  const useGitleaks = tools.has("gitleaks");
  const useFio = tools.has("fio");
  // The binary probe runs at construction (the preflight boundary): PATH
  // → realpath → sha256 once, then every scan spawns that pinned path.
  // fio-only skips the probe entirely — it never touches the binary.
  const binary = useGitleaks
    ? resolveGitleaksBinary(options.binaryDeps ?? {})
    : undefined;
  // "+gl:missing" is a sentinel, not a digest: it records "gitleaks was
  // selected but absent" and flips to the real sha256 when a binary
  // appears — a resume fingerprint then rejects the drift instead of
  // silently resuming against a different coverage.
  const version = useGitleaks
    ? `${OSS_DETECTOR_VERSION}+gl:${binary?.sha256 ?? "missing"}`
    : OSS_DETECTOR_VERSION;
  const deps: OssScanDeps = {
    options,
    gitleaks: { current: null },
    binary,
    useGitleaks,
    useFio,
    fio: createFioRunner(options),
    version,
  };
  // gitleaks runs repo-side — it still covers files the read pipeline
  // skipped (oversized/binary/undecodable); spec: oss own engine limits.
  // fio-only inspects decoded text only, so path-only items honestly
  // report stream-skipped instead of a vacuous "checked".
  return {
    id: "oss",
    version,
    dependsOnPaths: useGitleaks,
    scansSkipped: useGitleaks,
    scan: (input) => scanFile(input, deps),
    close: deps.fio.close,
  };
};
