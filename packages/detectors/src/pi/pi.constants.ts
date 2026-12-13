export const PI_DETECTOR_ID = "pi" as const;
const KIB = 1024;
const MAX_FILE_KIB = 256;
export const PI_MAX_FILE_BYTES = MAX_FILE_KIB * KIB;

/** Malformed or fully unverifiable verdicts, a missing message and abnormal
 * stop reasons (`pi-stop-error`/`-aborted`/`-other`) are stochastic slips;
 * bound re-invocation before surfacing the cause code. */
export const PI_VERDICT_MAX_ATTEMPTS = 3;

/** Files whose token estimate exceeds this many tokens are scanned in
 * line-aligned windows (spec detector-pi-agent-windows, windows for files over the
 * context); trusted `piWindowTokens` overrides it. Well under the
 * 131 072-token context: at ~113k tokens the model paraphrases excerpts,
 * at ~48k it still quotes them verbatim (measured 2026-10-12). */
export const PI_WINDOW_TOKENS = 48_000;

export const PI_DIAGNOSTICS = {
  verdictInvalid: "pi-verdict-invalid",
  noMessage: "pi-no-message",
  stopLength: "pi-stop-length",
  stopError: "pi-stop-error",
  /** `stopReason: error` whose provider text names a context overflow —
   * single-shot like `stopLength`: the same input reproduces it. */
  contextExceeded: "pi-context-exceeded",
  /** Informational: the file was scanned in N windows. */
  windowed: "pi-windowed",
  stopAborted: "pi-stop-aborted",
  stopOther: "pi-stop-other",
  excerptDropped: "pi-excerpt-dropped",
  fileTooLarge: "pi-file-too-large",
  emptyFile: "pi-empty-file",
  batchFallback: "pi-batch-fallback",
  batchMisattributed: "pi-batch-misattributed",
} as const;

/** Batch mode defaults (spec detector-pi-agent-batch "Pi batch mode") — the
 * mode is on by default and opted out of with `--no-pi-batch` /
 * `piBatch: false` (ADR 0011): a sub-batch holds at most five files and
 * roughly six thousand estimated input tokens. */
export const PI_BATCH_MAX_FILES = 5;
export const PI_BATCH_MAX_INPUT_TOKENS = 6000;
/** Byte-level planner hints: a unit should roughly map to one call —
 * items above ~9 KiB would go solo anyway (3 000 est ≈ 9,4 KiB). */
const BATCH_ITEM_KIB = 9;
const BATCH_BATCH_KIB = 20;
export const PI_BATCH_MAX_ITEM_BYTES = BATCH_ITEM_KIB * KIB;
export const PI_BATCH_MAX_BATCH_BYTES = BATCH_BATCH_KIB * KIB;
/** Batch calls cover several files at once — a wider deadline than the
 * per-file DEFAULT_PI_TIMEOUT_MS. */
export const PI_BATCH_TIMEOUT_MS = 300_000;
/** Fixed request cost (batch skill + service fields), measured on the
 * prototype; kept as a constant so packing needs no model round-trip. */
export const PI_BATCH_SKILL_OVERHEAD_TOKENS = 1235;
/** Per-file answer reserve — the model's visible answer plus hidden
 * reasoning measured at 613–704 output tokens per file. */
export const PI_BATCH_OUTPUT_RESERVE_TOKENS = 750;
/** Fraction of the context window kept unused as a safety margin. */
export const PI_BATCH_WINDOW_MARGIN = 0.05;

/** The suffix the batch mode adds to the detector version — shared with
 * the CLI's resume/stream-retry fingerprints, where `pi@…` stored
 * without it means the per-file identity (ADR 0011). */
export const PI_BATCH_VERSION_SUFFIX = "+batch";

/** Version includes the model; the batch mode adds `+batch` so its
 * cache/resume identity can never collide with the per-file mode. Bump
 * when accepted Pi evidence changes — 0.9.0: a file may be checked in
 * windows and the skill explains them. */
export const piDetectorVersion = (modelId: string, batch = false): string =>
  `pi@0.9.0:${modelId}${batch ? PI_BATCH_VERSION_SUFFIX : ""}`;
