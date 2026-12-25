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

const cannotRefuse = (): boolean => process.getuid?.() === 0 || process.platform === "win32";
const onWindows = (): boolean => process.platform === "win32";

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
    file: "packages/core/src/infrastructure/file-source/file-source.adapter-open-races.test.ts",
    names: [
      "readFileItem > reads a tracked path whose disk casing differs on a case-insensitive volume",
    ],
    reason: "needs a case-insensitive volume",
  },
  {
    file: "packages/detectors/src/oss/gitleaks/gitleaks.adapter-failures.test.ts",
    names: [
      "runGitleaksScan: orphan cleanup permission failure > an orphan that cannot be removed → ok:true plus an oss-gitleaks-cleanup diagnostic",
      "runGitleaksScan: staging copy failure > staging copy failure → oss-gitleaks-staging",
    ],
    reason: ROOT_IGNORES,
    when: cannotRefuse,
  },
  {
    file: "packages/detectors/src/oss/gitleaks/gitleaks-tmp-sweep.test.ts",
    names: [
      "sweepStaleTempDirs: ownership, failures and missing base > counts a removal failure instead of throwing",
    ],
    reason: ROOT_IGNORES,
    when: cannotRefuse,
  },
  {
    file: "packages/detectors/src/oss/gitleaks-stage/gitleaks-stage.adapter-encoding.test.ts",
    names: [
      "stageTrackedGitleaksFiles per-file failures > a failure of one file under the pool rejects with that error, not an AbortError",
    ],
    reason: ROOT_IGNORES,
    when: cannotRefuse,
  },
  {
    file: "packages/detectors/src/oss/gitleaks-stage/gitleaks-stage.adapter.test.ts",
    names: [
      "stageTrackedGitleaksFiles staging directory permission errors > an EACCES while creating the staging directory still fails the stream, it is not a collision",
    ],
    reason: ROOT_IGNORES,
    when: cannotRefuse,
  },
  {
    file: "packages/detectors/src/oss/gitleaks-stage/gitleaks-stage.adapter.test.ts",
    names: [
      "stageTrackedGitleaksFiles manifest spelling on case-insensitive volumes > preserves manifest spelling when the volume resolves different casing",
    ],
    reason: "needs a case-insensitive volume",
  },
  {
    file: "packages/detectors/src/oss/gitleaks-report/gitleaks-report-archive.test.ts",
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
    file: "tools/repository/stop-list.test.ts",
    names: ["stop-list > checks the private list when available"],
    reason: "the private list is not on this machine",
  },
];
