import type { DetectorId, Finding, GroupCompleted } from "@codescan/core";
import { streamKeyOf } from "@codescan/core";
import type { GroupStreamStatus, OpenScanInput } from "@codescan/history";

const groupFor = (paths: readonly string[], sha256: string): GroupCompleted["scan"]["group"] => ({
  canonical: {
    path: paths[0] ?? "x",
    absPath: `/repo/${paths[0] ?? "x"}`,
    mode: 0o10_0644,
    sha256,
    sizeBytes: 10,
  },
  members: paths.map((path) => ({
    path,
    absPath: `/repo/${path}`,
    mode: 0o10_0644,
    sha256,
    sizeBytes: 10,
  })),
  paths,
});

const scanFor = (
  ...[spec, paths, sha256, perStream]: [
    spec: SplitType0001,
    paths: readonly string[],
    sha256: string,
    perStream: readonly (readonly [DetectorId, GroupStreamStatus])[],
  ]
): GroupCompleted["scan"] => ({
  group: groupFor(paths, sha256),
  findings: spec.findings ?? [],
  errorCode: undefined,
  diagnostics: [],
  usageByDetector: new Map(),
  piCalled: false,
  perStream: new Map(perStream),
});

const resumeKeysFor = (
  perStream: readonly (readonly [DetectorId, GroupStreamStatus])[],
  sha256: string,
): readonly string[] =>
  // Derived from the checked streams, exactly like newResumeKeys: a fixture
  // reporting `oss` as checked must not hand out a `agw` resume key.
  perStream
    .filter(([, status]) => status === "checked")
    .map(([id]) => `${sha256}|${streamKeyOf(id)}`);

export const completedGroup = (spec: SplitType0001 = {}): GroupCompleted => {
  const paths = spec.paths ?? ["src/hr/payroll.ts"];
  const sha256 = spec.sha256 ?? "a".repeat(64);
  const perStream = spec.perStream ?? [["agw", "checked"] as const];
  return {
    sha256,
    paths,
    scan: scanFor(spec, paths, sha256, perStream),
    resumeKeys: resumeKeysFor(perStream, sha256),
  };
};
export const scanInput = (over: Partial<OpenScanInput> = {}): OpenScanInput => ({
  id: "scan-1",
  targetDir: "/repos/erp-monolith",
  streams: ["agw"],
  configHash: "cfg-1",
  reveal: false,
  total: 3,
  startedAt: 1000,
  ...over,
});

interface SplitType0001 {
  paths?: readonly string[];
  sha256?: string;
  findings?: readonly Finding[];
  perStream?: readonly (readonly [DetectorId, GroupStreamStatus])[];
}
