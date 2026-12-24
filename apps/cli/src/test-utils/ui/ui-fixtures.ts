import type { DetectorId, Finding, GroupCompleted } from "@codescan/core";
import { streamKeyOf } from "@codescan/core";
import type { GroupStreamStatus, OpenScanInput } from "@codescan/history";

interface CompletedGroupSpec {
  paths?: readonly string[];
  sha256?: string;
  findings?: readonly Finding[];
  perStream?: readonly (readonly [DetectorId, GroupStreamStatus])[];
}

const groupFor = (
  paths: readonly string[],
  contentHash: string,
): GroupCompleted["scan"]["group"] => ({
  canonical: {
    path: paths[0] ?? "x",
    absPath: `/repo/${paths[0] ?? "x"}`,
    mode: 0o10_0644,
    sha256: contentHash,
    sizeBytes: 10,
  },
  members: paths.map((path) => ({
    path,
    absPath: `/repo/${path}`,
    mode: 0o10_0644,
    sha256: contentHash,
    sizeBytes: 10,
  })),
  paths,
});

const resumeKeysFor = (
  perStream: readonly (readonly [DetectorId, GroupStreamStatus])[],
  contentHash: string,
): readonly string[] =>
  // Derived from the checked streams, exactly like newResumeKeys: a fixture
  // reporting `oss` as checked must not hand out a `agw` resume key.
  perStream
    .filter(([, status]) => status === "checked")
    .map(([id]) => `${contentHash}|${streamKeyOf(id)}`);

const digestLength = 64;

export const completedGroup = (spec: CompletedGroupSpec = {}): GroupCompleted => {
  const paths = spec.paths ?? ["src/hr/payroll.ts"];
  const contentHash = spec.sha256 ?? "a".repeat(digestLength);
  const perStream = spec.perStream ?? [["agw", "checked"] as const];
  return {
    sha256: contentHash,
    paths,
    scan: {
      group: groupFor(paths, contentHash),
      findings: spec.findings ?? [],
      errorCode: undefined,
      diagnostics: [],
      usageByDetector: new Map(),
      piCalled: false,
      perStream: new Map(perStream),
    },
    resumeKeys: resumeKeysFor(perStream, contentHash),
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
