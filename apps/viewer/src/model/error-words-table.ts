/** Shared plain-word entries, one per safe diagnostic code (see
 * `error-words.ts` for the lookup and the vocabulary coverage test). */

import type { ErrorScope } from "./error-words.js";

type Entry = readonly [what: string, why: string, fix: string, scope: ErrorScope];

const RERUN = "Rerun the scan.";
const SKIP_FILE = "Skip this file.";
const NO_ANSWER = "did not answer";
const SETUP_AGW =
  "Set AGW_API_KEY and AGW_USER_ID in the environment of `code-scanner ui`, then restart.";
const BUSY_SERVICE = "the service was busy or unreachable (VPN, outage)";
const RETRY_LATER = "Retry later; resume re-checks the file.";
const NOT_CONFIGURED = "is not configured";
const REFUSED_FILE = "refused this file";
const SKIPPED_FILE = "skipped this file";
const GITLEAKS_FAILED = "failed";
const GITLEAKS_FIX = "Install gitleaks and see the log.";
const FIO_HUNG = "hung on this file";
const FIO_WHY = "fio hit the 30 s limit";
const PI_SILENT_WHY = "the model profile was unreachable or the run timed out";
const PI_SILENT_FIX = "Check the model profile, then retry.";
const INTERNAL_WHAT = "hit an internal error";
const INTERNAL_WHY = "something broke inside the run";

type Maker = (what: string, why: string, fix: string) => Entry;
const setup: Maker = (what, why, fix) => [what, why, fix, "setup"];
const transient: Maker = (what, why, fix) => [what, why, fix, "transient"];
const fileSkip = (what: string, why: string, fix = SKIP_FILE): Entry => [what, why, fix, "file"];
const broken = (why: string): Entry => [INTERNAL_WHAT, why, RERUN, "internal"];

const AGW_BUSY: Entry = transient(NO_ANSWER, BUSY_SERVICE, RETRY_LATER);
const PI_SILENT: Entry = transient(NO_ANSWER, PI_SILENT_WHY, PI_SILENT_FIX);

const TABLE: Readonly<Record<string, Entry>> = {
  "agw-auth": setup(
    // Mirrors AGW_AUTH_WHAT/AGW_AUTH_WHY in @codescan/core (the server
    // verdict source): the browser bundle cannot runtime-import the core
    // barrel (Node adapters), so error-words.test.ts pins them equal.
    "rejected the credentials",
    "access may have been removed or the key expired",
    "Choose other streams or ask for access.",
  ),
  "agw-invalid-config": setup(NOT_CONFIGURED, "its settings are invalid", SETUP_AGW),
  "agw-missing-api-key": setup(NOT_CONFIGURED, "AGW_API_KEY is not set", SETUP_AGW),
  "agw-missing-user-id": setup(NOT_CONFIGURED, "AGW_USER_ID is not set", SETUP_AGW),
  "agw-invalid-base-url": setup(NOT_CONFIGURED, "its base URL is invalid", SETUP_AGW),
  "agw-verification-required": setup(
    "needs manual verification",
    "the key is not verified",
    "Open the AGW console and verify the key.",
  ),
  "agw-deadline": AGW_BUSY,
  "agw-fetch-failed": AGW_BUSY,
  "agw-submit-http": AGW_BUSY,
  "agw-submit-malformed": AGW_BUSY,
  "agw-poll-http": AGW_BUSY,
  "agw-poll-malformed": AGW_BUSY,
  "agw-poll-failed": AGW_BUSY,
  "agw-poll-unknown-status": AGW_BUSY,
  "agw-poll-exhausted": AGW_BUSY,
  "agw-completed-malformed": AGW_BUSY,
  "agw-mapping-http": AGW_BUSY,
  "agw-mapping-malformed": AGW_BUSY,
  "agw-rate-limited": transient(
    "was rate-limited",
    "too many requests went out at once",
    "Wait a minute, then retry.",
  ),
  "agw-server-error": transient(NO_ANSWER, BUSY_SERVICE, RETRY_LATER),
  "agw-submit-rejected": fileSkip(
    REFUSED_FILE,
    "the file was empty or too large",
    "Skip this file or shrink it.",
  ),
  "agw-empty-file": fileSkip(REFUSED_FILE, "the file is empty"),
  "agw-response-overflow": fileSkip(
    REFUSED_FILE,
    "the response was too large",
    "Skip this file or shrink it.",
  ),
  "agw-internal": broken(INTERNAL_WHY),
  "pi-spawn-failed": setup(
    "is not installed",
    "the pi binary was not found on PATH",
    "Install pi and put it on PATH.",
  ),
  "pi-timeout": PI_SILENT,
  "pi-exit": PI_SILENT,
  "pi-output-overflow": PI_SILENT,
  "pi-error": PI_SILENT,
  "pi-no-message": PI_SILENT,
  "pi-stop-length": PI_SILENT,
  "pi-stop-error": PI_SILENT,
  "pi-stop-aborted": PI_SILENT,
  "pi-stop-other": PI_SILENT,
  "pi-scan-aborted": PI_SILENT,
  "pi-batch-fallback": PI_SILENT,
  "pi-batch-misattributed": PI_SILENT,
  "pi-file-too-large": fileSkip(
    SKIPPED_FILE,
    "the file exceeds the Pi size limit",
    "Split the file or skip it.",
  ),
  "pi-context-exceeded": fileSkip(
    "could not fit this file",
    "one window of the file exceeds the model's context window",
    "Lower piWindowTokens in the trusted --config or split the file.",
  ),
  "pi-windowed": fileSkip(
    "checked this file in windows",
    "the file is larger than the window target, so it went to the model in several windows",
    "Nothing to do.",
  ),
  "pi-empty-file": fileSkip(SKIPPED_FILE, "the file is empty"),
  "pi-excerpt-dropped": fileSkip(SKIPPED_FILE, "no excerpt survived for the file"),
  "pi-verdict-invalid": broken("its verdict did not parse"),
  "pi-review-invalid": broken("its review did not parse"),
  "pi-review-shape": broken("its review had the wrong shape"),
  "pi-review-count": broken("its review count mismatched"),
  "pi-review-source": broken("its review source mismatched"),
  "pi-review-reason": broken("its review reason mismatched"),
  "pi-review-citation": broken("its review citation mismatched"),
  "oss-gitleaks-spawn": transient(GITLEAKS_FAILED, "gitleaks would not start", GITLEAKS_FIX),
  "oss-gitleaks-exit": transient(GITLEAKS_FAILED, "gitleaks exited with an error", GITLEAKS_FIX),
  "oss-gitleaks-report-parse": transient(
    GITLEAKS_FAILED,
    "its report did not parse",
    "See the log and retry.",
  ),
  "oss-gitleaks-cleanup": broken("its temp files could not be cleaned"),
  "oss-gitleaks-staging": broken("its staging area broke"),
  "oss-gitleaks-stage-collision": broken("its staging area collided"),
  "oss-gitleaks-incomplete": transient(
    "did not finish the archive scan",
    "the fallback did not inspect the archive contents",
    "See the log and retry the scan.",
  ),
  "oss-tmp-inside-tree": setup(
    "is misconfigured",
    "its temp dir sits inside the scanned tree",
    "Move the temp dir outside the tree.",
  ),
  "oss-fio-worker": transient(
    "failed on this file",
    "the name-check worker failed",
    "Retry the scan.",
  ),
  "oss-fio-timeout": fileSkip(FIO_HUNG, FIO_WHY),
  "oss-scan-aborted": transient("was aborted", "the oss run stopped early", "Retry the scan."),
  "custom-invalid-config": setup(
    NOT_CONFIGURED,
    "its settings are invalid",
    "Fix the custom stream settings.",
  ),
  "custom-missing-env": setup(
    NOT_CONFIGURED,
    "its environment variable is not set",
    "Set the variable and restart.",
  ),
  "custom-timeout": transient(NO_ANSWER, "the custom tool timed out", "Retry later."),
  "custom-spawn-failed": transient(
    "would not start",
    "its binary was not found",
    "Install it and put it on PATH.",
  ),
  "custom-exit": transient(
    NO_ANSWER,
    "the custom tool exited with an error",
    "See the log and retry.",
  ),
  "custom-http-failed": transient(NO_ANSWER, "its HTTP call failed", "Retry later."),
  "custom-output-overflow": fileSkip(SKIPPED_FILE, "its output was too large"),
  "custom-response-overflow": fileSkip(SKIPPED_FILE, "its response was too large"),
  "custom-response-malformed": broken("its response did not parse"),
  "custom-unexpected": broken("it failed in an unexpected way"),
  "custom-excerpt-dropped": fileSkip(SKIPPED_FILE, "no excerpt survived for the file"),
  "custom-kind-unmapped": broken("its kind did not map"),
  "custom-line-invalid": broken("its line number was invalid"),
  "custom-entity-invalid": broken("its entity was invalid"),
  "detector-unhandled": broken(INTERNAL_WHY),
  "file-path-encoding": fileSkip(
    "could not read the file",
    "the path is not valid UTF-8",
    "Rename the file using UTF-8 and rerun the scan.",
  ),
  "cache-warnings-unavailable": fileSkip(
    "used an older cache entry",
    "warnings were not recorded",
    "Rerun without the cache.",
  ),
  "detector-error": broken("a detector could not check this file"),
  "detector-diagnostic": broken("a detector reported a warning"),
  "file-stat-failed": broken("the file could not be read"),
  "file-read-failed": broken("the file could not be read"),
  "file-changed": broken("the file changed mid-scan"),
  "finding-invalid": broken("a finding did not validate"),
  "cache-flush-failed": broken("the cache could not be flushed"),
};

export const ERROR_TABLE: Readonly<Record<string, Entry>> = TABLE;
