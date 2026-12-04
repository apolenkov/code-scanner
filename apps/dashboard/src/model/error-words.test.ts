import {
  AGW_AUTH_REJECTED_REASON,
  AGW_AUTH_WHAT,
  AGW_AUTH_WHY,
} from "@codescan/core";
import { describe, expect, it } from "vitest";

import {
  errorCodeMatchesStream,
  errorStreamOf,
  errorWordsFor,
  hasErrorWords,
} from "./error-words.js";

/** Mirror of the core allowlist
 * (`packages/core/src/application/safe-diagnostic-codes.ts`): the set is
 * not exported, so the test keeps a frozen copy — drift shows up here. */
const ALLOWLIST = [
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
  "pi-gate-error pi-gate-invalid pi-gate-disabled",
  "pi-review-shape pi-review-count pi-review-source pi-review-reason pi-review-citation",
  "oss-gitleaks-spawn oss-gitleaks-exit oss-gitleaks-report-parse",
  "oss-gitleaks-cleanup oss-gitleaks-staging oss-gitleaks-stage-collision",
  "oss-tmp-inside-tree oss-fio-worker oss-fio-timeout oss-scan-aborted",
  "custom-invalid-config custom-missing-env custom-timeout custom-spawn-failed",
  "custom-exit custom-output-overflow custom-http-failed",
  "custom-response-overflow custom-response-malformed custom-unexpected",
  "custom-excerpt-dropped custom-kind-unmapped custom-line-invalid custom-entity-invalid",
  "detector-unhandled",
  "file-stat-failed file-read-failed file-changed",
  "finding-invalid cache-flush-failed",
].flatMap((family) => family.split(" "));

describe("errorWordsFor", () => {
  it("covers every code from the allowlist", () => {
    expect(ALLOWLIST.length).toBeGreaterThan(70);
    for (const code of ALLOWLIST) {
      expect(hasErrorWords(code), code).toBe(true);
      const words = errorWordsFor(code);
      expect(words.what.length, code).toBeGreaterThan(0);
      expect(words.fix.length, code).toBeGreaterThan(0);
    }
  });

  it("words the window codes: context overflow as a file-size limit, windowing as a note", () => {
    const exceeded = errorWordsFor("pi-context-exceeded");
    expect(`${exceeded.what} ${exceeded.why}`).toContain("context window");
    expect(exceeded.fix).toContain("piWindowTokens");
    const windowed = errorWordsFor("pi-windowed");
    expect(`${windowed.what} ${windowed.why}`).toContain("windows");
    expect(windowed.fix).toContain("Nothing to do");
  });

  it("words agw-auth as removed access, never as a missing key", () => {
    const words = errorWordsFor("agw-auth");
    expect(`${words.what} ${words.why} ${words.fix}`).toContain(
      "may have been removed or the key expired",
    );
    expect(`${words.what} ${words.why} ${words.fix}`).not.toContain(
      "key missing",
    );
  });

  it("matches the shared stream-check rejection phrase", () => {
    const words = errorWordsFor("agw-auth");
    expect(words.what).toBe(AGW_AUTH_WHAT);
    expect(words.why).toBe(AGW_AUTH_WHY);
    expect(`Anonymization gateway ${words.what} — ${words.why}`).toBe(
      AGW_AUTH_REJECTED_REASON,
    );
  });

  it("falls back to safe text for an unknown code", () => {
    expect(hasErrorWords("nope-not-real")).toBe(false);
    const words = errorWordsFor("nope-not-real");
    expect(words.what).toContain("nope-not-real");
    expect(words.scope).toBe("internal");
  });

  it("matches codes to their own stream, families to any stream", () => {
    expect(errorCodeMatchesStream("agw-auth", "agw")).toBe(true);
    expect(errorCodeMatchesStream("agw-auth", "pi")).toBe(false);
    expect(errorCodeMatchesStream("pi-timeout", "pi")).toBe(true);
    expect(errorCodeMatchesStream("file-read-failed", "pi")).toBe(true);
    expect(errorCodeMatchesStream("detector-unhandled", "agw")).toBe(true);
    expect(errorCodeMatchesStream("nope-not-real", "agw")).toBe(false);
  });

  it("blames the code's stream instead of the first error", () => {
    expect(errorStreamOf({ pi: "error", agw: "error" }, "agw-auth")).toBe(
      "agw",
    );
    expect(errorStreamOf({ agw: "error", pi: "error" }, "pi-timeout")).toBe(
      "pi",
    );
    expect(errorStreamOf({ pi: "error" }, "agw-auth")).toBe("pi");
    expect(errorStreamOf({ oss: "checked" }, "agw-auth")).toBe("tool");
  });
});
