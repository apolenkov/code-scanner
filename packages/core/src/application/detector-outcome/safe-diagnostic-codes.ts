// Diagnostics persist into summary.json — an adapter's code/message is
// untrusted text that can carry file content or a secret (spec
// scan-orchestration: diagnostics without content). A code survives only
// as one of the stable built-in literals below — a fixed allowlist
// cannot smuggle content — and every message is generated in the
// pipeline, never copied and never regex-masked.

const SAFE_DIAGNOSTIC_CODES: ReadonlySet<string> = new Set(
  [
    "agw-invalid-config agw-missing-api-key agw-missing-user-id agw-invalid-base-url",
    "agw-deadline agw-fetch-failed agw-submit-http agw-submit-malformed",
    "agw-poll-http agw-poll-malformed agw-poll-failed agw-poll-unknown-status",
    "agw-poll-exhausted agw-completed-malformed agw-mapping-http agw-mapping-malformed",
    "agw-empty-file agw-response-overflow agw-internal",
    "agw-auth agw-rate-limited agw-server-error agw-submit-rejected",
    "agw-verification-required",
    "pi-timeout pi-spawn-failed pi-exit pi-output-overflow pi-error",
    "pi-no-message pi-stop-length pi-stop-error pi-stop-aborted pi-stop-other",
    "pi-context-exceeded pi-windowed",
    "pi-verdict-invalid pi-review-invalid pi-excerpt-dropped pi-file-too-large pi-empty-file",
    "pi-scan-aborted pi-batch-fallback pi-batch-misattributed",
    "pi-review-shape pi-review-count pi-review-source pi-review-reason pi-review-citation",
    "oss-gitleaks-spawn oss-gitleaks-exit oss-gitleaks-report-parse",
    "oss-gitleaks-cleanup oss-gitleaks-staging oss-gitleaks-stage-collision",
    "oss-gitleaks-incomplete",
    "oss-tmp-inside-tree oss-fio-worker oss-fio-timeout oss-scan-aborted",
    "custom-invalid-config custom-missing-env custom-timeout custom-spawn-failed",
    "custom-exit custom-output-overflow custom-http-failed",
    "custom-response-overflow custom-response-malformed custom-unexpected",
    "custom-excerpt-dropped custom-kind-unmapped custom-line-invalid custom-entity-invalid",
    "detector-unhandled",
    "file-path-encoding file-stat-failed file-read-failed file-changed",
    "finding-invalid cache-flush-failed cache-warnings-unavailable detector-error detector-diagnostic",
  ].flatMap((family) => family.split(" ")),
);

/** Public diagnostic vocabulary for clients; never expose the mutable allowlist. */
export const listSafeDiagnosticCodes = (): readonly string[] =>
  Object.freeze([...SAFE_DIAGNOSTIC_CODES]);

/** Substitutes for adapter codes outside the allowlist. */
export const GENERIC_DIAGNOSTIC_CODE = "detector-diagnostic";
export const GENERIC_ERROR_CODE = "detector-error";

export const isSafeDiagnosticCode = (code: string): boolean => SAFE_DIAGNOSTIC_CODES.has(code);

/** `fallback` is a compile-time project literal at every call site (see
 * detector-outcome-shaping / scan-pipeline), never adapter
 * text, so only `code` needs the allowlist. */
export const safeCode = (code: string, fallback: string): string =>
  isSafeDiagnosticCode(code) ? code : fallback;
