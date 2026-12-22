// The tests that may be skipped, by file and full name, with the reason. A skip that is not
// listed here fails the run.

export interface AllowedSkip {
  readonly file: string;
  // Full test names as the runner prints them; a new test of the same file is not covered.
  readonly names: readonly string[];
  readonly reason: string;
  // Without it the skip is always lawful.
  readonly when?: () => boolean;
}

// CODESCAN_REQUIRE_GITLEAKS=1 (CI and the full check) makes a missing binary a failure.
const gitleaksOptional = (): boolean => process.env.CODESCAN_REQUIRE_GITLEAKS !== "1";
const cannotRefuse = (): boolean => process.getuid?.() === 0 || process.platform === "win32";
const onWindows = (): boolean => process.platform === "win32";

const NEEDS_GITLEAKS = "needs the gitleaks binary";
const NOT_REQUIRED = "the binary is not required in this run";
const ROOT_IGNORES = "root ignores the file permissions this test relies on";
const OPT_IN = "an opt-in run that needs a live service or an explicit switch";

export const allowedSkips: readonly AllowedSkip[] = [
  {
    file: "apps/cli/src/serve.test.ts",
    names: [
      "serveReport — viewer responses > serves the built viewer document under its CSP with intact bytes",
    ],
    reason: "needs the built viewer",
  },
  {
    file: "apps/cli/src/args/env-file.test.ts",
    names: [
      "loadDotenv — non-regular files > returns without blocking on a direct FIFO with no writer",
      "loadDotenv — non-regular files > returns without blocking on a symlink FIFO with no writer",
    ],
    reason: "needs mkfifo",
  },
  {
    file: "apps/cli/src/args/env-file.test.ts",
    names: [
      "loadDotenv — TLS verification > keeps TLS verification on after a .env asks to disable it (needs /usr/bin/openssl)",
    ],
    reason: "needs /usr/bin/openssl",
  },
  {
    file: "apps/cli/src/retry-attempts/same-text-paths.test.ts",
    names: [
      "same text under a name gitleaks skips > finds the secret in one run when the skipped name comes first",
      "same text under a name gitleaks skips > does not reuse the clean result of the skipped name for another name",
      "same text under a name gitleaks skips > checks again when a copy joins the skipped name",
    ],
    reason: NEEDS_GITLEAKS,
    when: gitleaksOptional,
  },
  {
    file: "packages/core/src/infrastructure/encoding-adapter/file-source.adapter-open-races.test.ts",
    names: [
      "readFileItem > reads a tracked path whose disk casing differs on a case-insensitive volume",
    ],
    reason: "needs a case-insensitive volume",
  },
  {
    file: "packages/detectors/src/oss/corp-toml/corp-toml.test.ts",
    names: ["gitleaks binary is installed when required"],
    reason: NOT_REQUIRED,
    when: gitleaksOptional,
  },
  {
    file: "packages/detectors/src/oss/corp-toml/corp-toml.test.ts",
    names: [
      "buildGitleaksConfig — real gitleaks binary: default config and apostrophes > default config parses and matches under the installed binary",
      "buildGitleaksConfig — real gitleaks binary: default config and apostrophes > a config with apostrophe markers parses — and the marker matches",
      "buildGitleaksConfig — real gitleaks binary: quotes and control characters > a '''-bearing domain and marker parse — and both match",
      "buildGitleaksConfig — real gitleaks binary: quotes and control characters > control characters in markers parse — unicode escapes match",
    ],
    reason: NEEDS_GITLEAKS,
    when: gitleaksOptional,
  },
  {
    file: "packages/detectors/src/oss/gitleaks.suppression.test.ts",
    names: [
      "gitleaks suppression by the scanned repo > ignores a tracked .gitleaksignore and inline gitleaks:allow",
    ],
    reason: NEEDS_GITLEAKS,
    when: gitleaksOptional,
  },
  {
    file: "packages/detectors/src/oss/gitleaks-tmp-sweep/gitleaks.unpack-limit.test.ts",
    names: [
      "gitleaks archive run file size limit — real binary > over the limit the nested archive is skipped and flagged, the plain file is kept, no partial copy stays",
      "gitleaks archive run file size limit — real binary > under the default limit the key inside the nested archive is found, with no note",
      "archives under a name that only holds the extension — real binary > finds the key inside pack.zipx",
      "archives under a name that only holds the extension — real binary > finds the key inside backup.zip.bak",
    ],
    reason: NEEDS_GITLEAKS,
    when: gitleaksOptional,
  },
  {
    file: "packages/detectors/src/oss/gitleaks-tmp-sweep/gitleaks.archive-names.test.ts",
    names: [
      "gitleaks over names that look like archives > reads the plain text of src/app.browser.js",
      "gitleaks over names that look like archives > reads the plain text of user.zipcode.ts",
      "gitleaks over names that look like archives > reads the plain text of build.target.json",
      "gitleaks over names that look like archives > reads the plain text of logo.zip.svg",
      "gitleaks over names that look like archives > reads the plain text of x.tar.docx",
      "gitleaks over names that look like archives > reads the plain text of notes.gz",
      "gitleaks over names that look like archives > gives the text copy the decoded cp1251 text",
      "gitleaks over names that look like archives > reads a text over the size cap",
      "gitleaks over names that look like archives > finds the key in both files of one text",
      "gitleaks over names that look like archives > opens a compressed file that has no zero byte",
    ],
    reason: NEEDS_GITLEAKS,
    when: gitleaksOptional,
  },
  {
    file: "packages/detectors/src/oss/gitleaks-tmp-sweep/gitleaks.lock-names.test.ts",
    names: [
      "gitleaks skipped names > reads lower-case names and maps findings back",
      "gitleaks skipped names > reads upper-case names and maps findings back",
    ],
    reason: NEEDS_GITLEAKS,
    when: gitleaksOptional,
  },
  {
    file: "packages/detectors/src/oss/gitleaks-exec/gitleaks-signature.test.ts",
    names: [
      "gitleaks file signatures — real binary > scans a headerless file under the renamed name and skips PE/ELF/zip signatures",
    ],
    reason: NEEDS_GITLEAKS,
    when: gitleaksOptional,
  },
  {
    file: "packages/detectors/src/oss/gitleaks-tmp-sweep/gitleaks.adapter-failures.test.ts",
    names: [
      "runGitleaksScan: orphan cleanup permission failure > an orphan that cannot be removed → ok:true plus an oss-gitleaks-cleanup diagnostic",
      "runGitleaksScan: staging copy failure > staging copy failure → oss-gitleaks-staging",
    ],
    reason: ROOT_IGNORES,
    when: cannotRefuse,
  },
  {
    file: "packages/detectors/src/oss/gitleaks-tmp-sweep/gitleaks-tmp-sweep.test.ts",
    names: [
      "sweepStaleTempDirs: ownership, failures and missing base > counts a removal failure instead of throwing",
    ],
    reason: ROOT_IGNORES,
    when: cannotRefuse,
  },
  {
    file: "packages/detectors/src/oss/gitleaks-stage-archive/gitleaks-stage.adapter-encoding.test.ts",
    names: [
      "stageTrackedGitleaksFiles per-file failures > a failure of one file under the pool rejects with that error, not an AbortError",
    ],
    reason: ROOT_IGNORES,
    when: cannotRefuse,
  },
  {
    file: "packages/detectors/src/oss/gitleaks-stage-archive/gitleaks-stage.adapter.test.ts",
    names: [
      "stageTrackedGitleaksFiles staging directory permission errors > an EACCES while creating the staging directory still fails the stream, it is not a collision",
    ],
    reason: ROOT_IGNORES,
    when: cannotRefuse,
  },
  {
    file: "packages/detectors/src/oss/gitleaks-stage-archive/gitleaks-stage.adapter.test.ts",
    names: [
      "stageTrackedGitleaksFiles manifest spelling on case-insensitive volumes > preserves manifest spelling when the volume resolves different casing",
    ],
    reason: "needs a case-insensitive volume",
  },
  {
    file: "packages/detectors/src/oss/gitleaks-exec/gitleaks-report-archive.test.ts",
    names: [
      "parseReport — POSIX file names > keeps a finding in a file whose name holds backslash and dots on POSIX",
    ],
    reason: "backslash separates path parts on Windows",
    when: onWindows,
  },
  {
    file: "packages/e2e/src/scale-smoke.test.ts",
    names: ["scale-smoke > runs the oss stream over a ~5000-file corpus"],
    reason: OPT_IN,
  },
  {
    file: "packages/e2e/src/recall/recall-oss.test.ts",
    names: ["gitleaks binary is installed when required"],
    reason: NOT_REQUIRED,
    when: gitleaksOptional,
  },
  {
    file: "packages/e2e/src/recall/recall-oss.test.ts",
    names: [
      "recall corpus — oss offline gate > finds every label whose contract names oss (contract recall 1.0)",
      "recall corpus — oss offline gate > loses no positive the baseline already finds",
      "recall corpus — oss offline gate > keeps false positives inside the baseline",
      "recall corpus — oss offline gate > reports baseline drift so a human can refresh it",
    ],
    reason: NEEDS_GITLEAKS,
    when: gitleaksOptional,
  },
  {
    file: "packages/e2e/src/recall/recall-live.test.ts",
    names: [
      "recall corpus — live Pi measurement > --streams pi",
      "recall corpus — live Pi measurement > --streams oss,pi",
    ],
    reason: OPT_IN,
  },
  {
    file: "packages/e2e/src/recall/recall-compare.test.ts",
    names: [
      "recall corpus — comparison with bare scanners > lets every run see the corpus",
      "recall corpus — comparison with bare scanners > matches the numbers on the evidence page",
      "recall corpus — comparison with bare scanners > gives the same counts on a second run",
    ],
    reason: OPT_IN,
  },
  {
    file: "packages/e2e/src/live-canary.test.ts",
    names: [
      "live canary > agw: submit→poll→mapping finds PERSON in the canary",
      "live canary > agw: the tail of a full chunk of token-dense text is still read",
      "live canary > pi: slim profile returns a completed scan of the canary",
    ],
    reason: OPT_IN,
  },
  {
    file: "tools/release-archive/stop-list.test.ts",
    names: ["stop-list > checks the private list when available"],
    reason: "the private list is not on this machine",
  },
];
