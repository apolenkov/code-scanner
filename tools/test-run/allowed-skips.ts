// The tests that may be skipped, by file and full name, with the reason. A skip that is not
// listed here fails the run. The list holds only what no host can run for every test:
// a real case-insensitive volume or the OS's own path semantics. Everything else — tools,
// permissions, opt-in suites — runs unconditionally or fails when its subject is missing.

export interface AllowedSkip {
  readonly file: string;
  // Full test names as the runner prints them; a new test of the same file is not covered.
  readonly names: readonly string[];
  readonly reason: string;
  // Without it the skip is always lawful.
  readonly when?: () => boolean;
}

const onWindows = (): boolean => process.platform === "win32";

export const allowedSkips: readonly AllowedSkip[] = [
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
