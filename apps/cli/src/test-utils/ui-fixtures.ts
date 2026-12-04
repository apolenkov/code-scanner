import type { DetectorId, Finding, GroupCompleted } from "@codescan/core";
import { streamKeyOf } from "@codescan/core";
import type { GroupStreamStatus, OpenScanInput } from "@codescan/history";

export const completedGroup = (
  spec: {
    paths?: readonly string[];
    sha256?: string;
    findings?: readonly Finding[];
    perStream?: readonly (readonly [DetectorId, GroupStreamStatus])[];
  } = {},
): GroupCompleted => {
  const paths = spec.paths ?? ["src/hr/payroll.ts"];
  const sha256 = spec.sha256 ?? "a".repeat(64);
  const perStream = spec.perStream ?? [["agw", "checked"] as const];
  return {
    sha256,
    paths,
    scan: {
      group: {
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
      },
      findings: spec.findings ?? [],
      errorCode: undefined,
      diagnostics: [],
      usageByDetector: new Map(),
      piCalled: false,
      perStream: new Map(perStream),
    },
    // Derived from the checked streams, exactly like newResumeKeys: a fixture
    // reporting `oss` as checked must not hand out a `agw` resume key.
    resumeKeys: perStream
      .filter(([, status]) => status === "checked")
      .map(([id]) => `${sha256}|${streamKeyOf(id)}`),
  };
};

export const scanInput = (
  over: Partial<OpenScanInput> = {},
): OpenScanInput => ({
  id: "scan-1",
  targetDir: "/repos/erp-monolith",
  streams: ["agw"],
  configHash: "cfg-1",
  reveal: false,
  total: 3,
  startedAt: 1000,
  ...over,
});
