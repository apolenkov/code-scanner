// The tests that may be skipped, by file and full name, with the reason. A skip that is not
// listed here fails the run. The list holds only what no host can run for every test:
// a real case-insensitive volume, the OS's own path semantics, a list kept outside the
// repository, or the canary of a live stream whose operator keys the run does not hold.
// Everything else — tools, permissions, opt-in suites — runs unconditionally or fails when
// its subject is missing.

export interface AllowedSkip {
  readonly file: string;
  // Full test names as the runner prints them; a new test of the same file is not covered.
  readonly names: readonly string[];
  readonly reason: string;
  // Without it the skip is always lawful.
  readonly when?: () => boolean;
}

const onWindows = (): boolean => process.platform === "win32";

const envSet = (name: string): boolean => (process.env[name] ?? "") !== "";

// A live run announces itself with LIVE=1; each canary stream also needs its own
// credentials, which belong to the operator. A run holding the keys of one stream
// must stay green, so the other stream's skipped canaries are lawful exactly while
// LIVE=1 and that stream's keys are absent — without LIVE=1 the skip is a mistake.
const liveWithoutKeys =
  (missing: () => boolean): (() => boolean) =>
  () =>
    process.env.LIVE === "1" && missing();

const agwKeysMissing = (): boolean =>
  !envSet("AGW_API_KEY") || !envSet("AGW_USER_ID") || !envSet("AGW_BASE_URL");

// Pi readiness as `live-canary.test.ts` computes it: provider, model, the name of the
// key variable, and that variable holding a key. An unset or empty name is missing too.
const piKeysMissing = (): boolean =>
  !envSet("LIVE_PI_PROVIDER_ID") ||
  !envSet("LIVE_PI_MODEL_ID") ||
  !envSet(process.env.LIVE_PI_API_KEY_ENV ?? "");

const LIVE_CANARY_FILE = "packages/e2e/src/live-canary.test.ts";

export const allowedSkips: readonly AllowedSkip[] = [
  {
    file: LIVE_CANARY_FILE,
    names: [
      "live canary > agw: submit→poll→mapping finds PERSON in the canary",
      "live canary > agw: the tail of a full chunk of token-dense text is still read",
    ],
    reason: "the live run holds the pi keys only; the agw keys belong to the operator",
    when: liveWithoutKeys(agwKeysMissing),
  },
  {
    file: LIVE_CANARY_FILE,
    names: ["live canary > pi: slim profile returns a completed scan of the canary"],
    reason: "the live run holds the agw keys only; the pi keys belong to the operator",
    when: liveWithoutKeys(piKeysMissing),
  },
  {
    file: "packages/core/src/infrastructure/file-source/file-source.adapter-open-races.test.ts",
    names: [
      "readFileItem > reads a tracked path whose disk casing differs on a case-insensitive volume",
    ],
    reason: "needs a case-insensitive volume",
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
    file: "tools/repository/stop-list.test.ts",
    names: ["stop-list > checks the private list when available"],
    reason:
      "the private list lives outside the repository and outside the sandboxed HOME, " +
      "the repository-checks spec wants a one-line skip when it is absent",
  },
];
