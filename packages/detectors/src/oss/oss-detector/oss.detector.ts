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
// detector.version ("oss@0.5.5+gl:<hex>", "+gl:missing" when unresolved)
// and flows into finding detectorVersion, the cache key and the resume
// fingerprint.

import type {
  Detector,
  DetectorInput,
  DetectorResult,
  RawFindingInput,
  ScanDiagnostic,
} from "@codescan/core";
import { INTERNAL_DOMAIN_SEED } from "@codescan/core";

import type { FioPool, FioPoolData } from "../fio/fio-pool.js";
import type { FioRunner } from "../fio/oss-fio-runner.js";
import { createFioRunner, DEFAULT_FIO_TASK_TIMEOUT_MS } from "../fio/oss-fio-runner.js";
import type { GitleaksRunResult, OssExecFileFn } from "../gitleaks/gitleaks.adapter.js";
import { runGitleaksScan } from "../gitleaks/gitleaks.adapter.js";
import { buildGitleaksConfig, DEFAULT_MARKERS } from "../gitleaks-run/corp-toml.js";
import type { GitleaksBinary, GitleaksBinaryDeps } from "../gitleaks-run/gitleaks-binary.js";
import { resolveGitleaksBinary } from "../gitleaks-run/gitleaks-binary.js";
import { isArchiveName, stagedName } from "../gitleaks-stage/gitleaks-stage-names.js";
import type { FioOutcome } from "./oss-findings.js";
import { mergeFindings } from "./oss-findings.js";
import type { Lazy } from "./oss-lazy.js";
import { lazyOf } from "./oss-lazy.js";
import type { OssTool } from "./oss-tools.js";
import { resolveOssTools } from "./oss-tools.js";

/** Bumped because what gitleaks sees changed (0.2.0: the staged text; 0.3.0:
 * archives unpacked to depth 2 and renamed containers/binaries; 0.5.0: the
 * findings of every path of identical files count): cached results computed
 * before must be re-checked. 0.5.1: yarn.lock staged under a text name.
 * 0.5.4: recheck marker endings and record warnings on fresh scans.
 * 0.5.5: retain adjacent custom markers. */
export const OSS_DETECTOR_VERSION = "oss@0.5.5";

/** Per-file FIO deadline — a task over it is aborted (Tinypool
 * terminates the worker) and the file reports `oss-fio-timeout`
 * instead of hanging the stream. */
export { DEFAULT_FIO_TASK_TIMEOUT_MS };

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

/** Re-reads the flag after an await — TS narrows the readonly `aborted`
 * to `false` past the early return, which would erase a mid-scan stop. */
const isAborted = (signal: AbortSignal): boolean => signal.aborted;

interface GitleaksRunRequest {
  readonly options: OssDetectorOptions;
  readonly binary: GitleaksBinary;
  readonly signal: AbortSignal;
}

interface GitleaksLazyRequest {
  readonly options: OssDetectorOptions;
  readonly binary: GitleaksBinary | undefined;
  readonly signal: AbortSignal;
}

const gitleaksRunInput = ({
  options,
  binary,
  signal,
}: GitleaksRunRequest): Parameters<typeof runGitleaksScan>[0] => ({
  repoRoot: options.repoRoot,
  configToml: buildGitleaksConfig(
    options.domains ?? INTERNAL_DOMAIN_SEED,
    options.markers ?? DEFAULT_MARKERS,
  ),
  markers: options.markers ?? DEFAULT_MARKERS,
  trackedPaths: options.trackedPaths,
  binaryPath: binary.path,
  signal,
  ...(options.maxFileBytes === undefined ? {} : { maxFileBytes: options.maxFileBytes }),
  ...(options.exec === undefined ? {} : { exec: options.exec }),
  ...(options.tmpDir === undefined ? {} : { tmpDir: options.tmpDir }),
  ...(options.gitleaksTimeoutMs === undefined ? {} : { timeoutMs: options.gitleaksTimeoutMs }),
});

const runGitleaksLazy = (
  lazy: Lazy<GitleaksRunResult>,
  request: GitleaksLazyRequest,
): Promise<GitleaksRunResult> => {
  // A binary that failed identity resolution is never spawned — the exec
  // could only reproduce the same ENOENT, so the run reports the typed
  // spawn error directly (the allowlisted code persists unchanged).
  if (request.binary === undefined) {
    return lazy.get(() =>
      Promise.resolve<GitleaksRunResult>({ ok: false, code: "oss-gitleaks-spawn" }),
    );
  }
  const binary = request.binary;
  // The repo-side run is memoized across files — the first dispatch's
  // signal owns it; a stop aborts the in-flight process for every caller.
  return lazy.get(() =>
    runGitleaksScan(gitleaksRunInput({ options: request.options, binary, signal: request.signal })),
  );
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

interface OssScanDeps {
  readonly options: OssDetectorOptions;
  readonly gitleaks: Lazy<GitleaksRunResult>;
  readonly binary: GitleaksBinary | undefined;
  readonly useGitleaks: boolean;
  readonly useFio: boolean;
  readonly fio: FioRunner;
  readonly version: string;
}

const SCAN_ABORTED = "oss-scan-aborted";
const INCOMPLETE = "oss-gitleaks-incomplete";

/** Zip containers (.jar, .docx) become archives only in the staged copy. */
const isStagedArchive = (path: string): boolean => isArchiveName(stagedName(path, undefined));

/** Engine halves → one detector result. A failed engine makes it an error
 * with that engine's code, and what the other one found travels with it
 * (spec detector-oss-rules); gitleaks wins when both failed. Gitleaks notes
 * (e.g. oss-gitleaks-cleanup) are never swallowed — the pipeline allowlists
 * the codes and generates the messages. The incomplete note belongs only to
 * the paths a log line named; other files keep their own verdict and notes. */
interface EngineResultInput {
  readonly gitleaksResult: GitleaksRunResult;
  readonly fioResult: FioOutcome;
  readonly paths: readonly string[];
  readonly version: string;
}

interface NotesInput {
  readonly findings: readonly RawFindingInput[];
  readonly incompleteNotes: readonly ScanDiagnostic[];
  readonly otherNotes: readonly ScanDiagnostic[];
  readonly incomplete: boolean;
}

const notesFor = (
  incompleteNotes: readonly ScanDiagnostic[],
  otherNotes: readonly ScanDiagnostic[],
  incomplete: boolean,
): { readonly diagnostics?: readonly ScanDiagnostic[] } => {
  const notes = incomplete ? [...incompleteNotes, ...otherNotes] : otherNotes;
  return notes.length === 0 ? {} : { diagnostics: notes };
};

const failedResult = (code: string, input: NotesInput): DetectorResult => ({
  status: "error",
  code,
  ...(input.findings.length === 0 ? {} : { findings: input.findings }),
  ...notesFor(input.incompleteNotes, input.otherNotes, input.incomplete),
});

const hasIncomplete = (gitleaksResult: GitleaksRunResult, paths: readonly string[]): boolean => {
  if (!gitleaksResult.ok) return false;
  return (
    (gitleaksResult.archiveFallback === true && paths.some(isStagedArchive)) ||
    paths.some((path) => gitleaksResult.incompletePaths?.has(path) === true)
  );
};

/** Engine halves → one detector result. A failed engine makes it an error
 * with that engine's code, and what the other one found travels with it
 * (spec detector-oss-rules); gitleaks wins when both failed. Gitleaks notes
 * (e.g. oss-gitleaks-cleanup) are never swallowed — the pipeline allowlists
 * the codes and generates the messages. The incomplete note belongs only to
 * the paths a log line named; other files keep their own verdict and notes. */
const engineResult = ({
  gitleaksResult,
  fioResult,
  paths,
  version,
}: EngineResultInput): DetectorResult => {
  const findings = mergeFindings({ gitleaksResult, fioResult, paths, version });
  const diagnostics = gitleaksResult.diagnostics ?? [];
  const incompleteNotes = diagnostics.filter(({ code }) => code === INCOMPLETE);
  const otherNotes = diagnostics.filter(({ code }) => code !== INCOMPLETE);
  const notesInput = { findings, incompleteNotes, otherNotes, incomplete: false };
  if (!gitleaksResult.ok) {
    return failedResult(gitleaksResult.code, notesInput);
  }
  if (hasIncomplete(gitleaksResult, paths)) {
    return failedResult(INCOMPLETE, { ...notesInput, incomplete: true });
  }
  if (!fioResult.ok) {
    return failedResult(
      fioResult.failure === "timeout" ? "oss-fio-timeout" : "oss-fio-worker",
      notesInput,
    );
  }
  return { status: "ok", findings, ...notesFor(incompleteNotes, otherNotes, false) };
};

/** Per-file scan. gitleaks runs repo-side — it still covers files the
 * read pipeline skipped (oversized/binary/undecodable); fio inspects
 * decoded text only. A stopped run must not spawn work or produce error
 * verdicts — skipped is never persisted, the group is re-checked on
 * resume. */
const scanEngines = async (
  input: DetectorInput,
  deps: OssScanDeps,
): Promise<readonly [GitleaksRunResult, FioOutcome]> =>
  Promise.all([
    deps.useGitleaks
      ? runGitleaksLazy(deps.gitleaks, {
          options: deps.options,
          binary: deps.binary,
          signal: input.signal,
        })
      : GITLEAKS_DISABLED,
    // Path-only items have no decoded text — FIO regex has nothing
    // to chew on; gitleaks attribution is what matters here.
    deps.useFio && input.item.text !== ""
      ? deps.fio.scan(input.item.text, input.signal)
      : FIO_DISABLED,
  ]);

const scanFile = async (input: DetectorInput, deps: OssScanDeps): Promise<DetectorResult> => {
  const paths = input.paths ?? [input.item.path];
  if (input.signal.aborted) {
    return { status: "skipped", reason: SCAN_ABORTED };
  }
  const [gitleaksResult, fioResult] = await scanEngines(input, deps);
  const aborted = isAborted(input.signal) && (!gitleaksResult.ok || !fioResult.ok);
  if (aborted) {
    const findings = mergeFindings({
      gitleaksResult,
      fioResult,
      paths,
      version: deps.version,
    });
    return findings.length === 0
      ? { status: "skipped", reason: SCAN_ABORTED }
      : { status: "error", code: SCAN_ABORTED, findings };
  }
  return engineResult({ gitleaksResult, fioResult, paths, version: deps.version });
};

/** "+gl:missing" is a sentinel, not a digest: it records "gitleaks was
 * selected but absent" and flips to the real sha256 when a binary
 * appears — a resume fingerprint then rejects the drift instead of
 * silently resuming against a different coverage. */
const versionWithGitleaks = (sha256: string | undefined): string =>
  `${OSS_DETECTOR_VERSION}+gl:${sha256 ?? "missing"}`;

/**
 * Creates the oss detector. `workerCount:0` — in-process FIO
 * (tests/debug); otherwise a worker_threads pool. close() is mandatory
 * at the end (terminates workers).
 */
export const createOssDetector = (options: OssDetectorOptions): OssDetector => {
  const tools = resolveOssTools(options.tools);
  const useGitleaks = tools.has("gitleaks");
  // The binary probe runs at construction (the preflight boundary): PATH
  // → realpath → sha256 once, then every scan spawns that pinned path.
  // fio-only skips the probe entirely — it never touches the binary.
  const binary = useGitleaks ? resolveGitleaksBinary(options.binaryDeps ?? {}) : undefined;
  const version = useGitleaks ? versionWithGitleaks(binary?.sha256) : OSS_DETECTOR_VERSION;
  const deps: OssScanDeps = {
    options,
    gitleaks: lazyOf<GitleaksRunResult>(),
    binary,
    useGitleaks,
    useFio: tools.has("fio"),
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
