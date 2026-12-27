import { describe, expect, it } from "vitest";

import type { Finding } from "../../domain/finding/finding.js";
import { piDisabledReport } from "../pi/pi-disabled-report.js";
import { buildPiReportData, buildVerdicts, skippedFileCount } from "./scan-aggregation.js";
import type { DedupeGroup, GroupScan, ScanConfig } from "./scan-types.js";

const group = (path: string, skippedReason?: DedupeGroup["skippedReason"]): DedupeGroup => {
  const canonical = {
    path,
    absPath: `/repo/${path}`,
    mode: 0o10_0644,
    sha256: skippedReason === undefined ? `sha-${path}` : "",
    sizeBytes: skippedReason === undefined ? 7 : 0,
  };
  return {
    canonical,
    members: [canonical],
    paths: [path],
    ...(skippedReason === undefined ? {} : { skippedReason }),
  };
};

const groupScan = (
  path: string,
  options: {
    readonly skippedReason?: DedupeGroup["skippedReason"];
    readonly piStatus?: GroupScan["piStatus"];
    readonly piReason?: GroupScan["piReason"];
    readonly piSelectionReason?: GroupScan["piSelectionReason"];
    readonly piCalled?: boolean;
  } = {},
): GroupScan => ({
  group: group(path, options.skippedReason),
  findings: [],
  errorCode: undefined,
  diagnostics: [],
  usageByDetector: new Map(),
  piCalled: options.piCalled ?? false,
  ...(options.piStatus === undefined ? {} : { piStatus: options.piStatus }),
  ...(options.piReason === undefined ? {} : { piReason: options.piReason }),
  ...(options.piSelectionReason === undefined
    ? {}
    : { piSelectionReason: options.piSelectionReason }),
  perStream: new Map([
    ["oss", "checked"],
    ["agw", "checked"],
  ]),
});

const PI_CONFIG: ScanConfig = {
  targetDir: "/repo",
  streams: ["oss", "agw", "pi"],
  maxFileBytes: 1024 * 1024,
  concurrency: { files: 4, agw: 8, pi: 2, oss: 4 },
  reveal: false,
  cacheEnabled: true,
  configHash: "cfg",
};

const fusedFinding = (path: string): Finding => ({
  id: `finding-${path}`,
  paths: [path],
  kind: "person-name",
  detectors: ["oss"],
  severity: "low",
  excerpt: "masked",
  confidence: "low",
  detectorVersion: "oss@test",
});

const CAPPED_SCANS = [
  groupScan("capped.ts", {
    piStatus: "technical-skip",
    piReason: "pi-file-cap",
    piSelectionReason: "full-mode",
  }),
  groupScan("stopped.ts", {
    piStatus: "technical-skip",
    piReason: "scan-stopped",
    piSelectionReason: "full-mode",
  }),
];

const CAPPED_VERDICTS = [
  {
    path: "capped.ts",
    verdict: "skipped",
    reason: "detector-skip",
    findingIds: [],
    piStatus: "technical-skip",
    piReason: "pi-file-cap",
    piSelectionReason: "full-mode",
  },
  {
    path: "stopped.ts",
    verdict: "skipped",
    reason: "detector-skip",
    findingIds: [],
    piStatus: "technical-skip",
    piReason: "scan-stopped",
    piSelectionReason: "full-mode",
  },
];

const PI_REPORT_SCANS = [
  groupScan("checked.ts", {
    piStatus: "checked",
    piReason: "full-mode",
    piSelectionReason: "full-mode",
    piCalled: true,
  }),
  groupScan("capped.ts", {
    piStatus: "technical-skip",
    piReason: "pi-file-cap",
    piSelectionReason: "full-mode",
  }),
  groupScan("big.bin", {
    skippedReason: "size",
    piStatus: "technical-skip",
    piReason: "file-excluded",
  }),
];

describe("buildVerdicts", () => {
  it("a pseudo-group keeps its read-phase reason when pi excludes it", () => {
    const scans = [
      groupScan("big.bin", {
        skippedReason: "size",
        piStatus: "technical-skip",
        piReason: "file-excluded",
      }),
    ];

    expect(buildVerdicts(scans, [], [])).toEqual([
      {
        path: "big.bin",
        verdict: "skipped",
        reason: "size",
        findingIds: [],
        piStatus: "technical-skip",
        piReason: "file-excluded",
      },
    ]);
  });
});

describe("buildVerdicts (part 2)", () => {
  it("a not-selected group with findings is flagged, never skipped", () => {
    const scans = [
      groupScan("hot.ts", {
        piStatus: "not-selected",
        piReason: "pi-not-selected",
      }),
    ];

    expect(buildVerdicts(scans, [], [fusedFinding("hot.ts")])).toEqual([
      {
        path: "hot.ts",
        verdict: "flagged",
        findingIds: ["finding-hot.ts"],
        piStatus: "not-selected",
        piReason: "pi-not-selected",
      },
    ]);
  });
});

describe("buildVerdicts (part 3)", () => {
  it("a selected-but-uncalled group (piMaxFiles, stop) is skipped, never clean", () => {
    expect(buildVerdicts(CAPPED_SCANS, [], [])).toEqual(CAPPED_VERDICTS);
  });
});

describe("buildVerdicts (part 4)", () => {
  it("a checked pi state still allows clean", () => {
    const scans = [
      groupScan("ok.ts", {
        piStatus: "checked",
        piReason: "full-mode",
        piSelectionReason: "full-mode",
        piCalled: true,
      }),
    ];

    expect(buildVerdicts(scans, [], [])).toEqual([
      {
        path: "ok.ts",
        verdict: "clean",
        findingIds: [],
        piStatus: "checked",
        piReason: "full-mode",
        piSelectionReason: "full-mode",
      },
    ]);
  });
});

describe("piDisabledReport", () => {
  it("returns zero full-mode counters and null provenance", () => {
    expect(piDisabledReport()).toEqual({
      piCoverage: {
        mode: "full",
        eligible: 0,
        selected: 0,
        checked: 0,
        notSelected: 0,
        errors: 0,
        technicalSkipped: 0,
        calls: 0,
      },
      piProvenance: null,
    });
  });
});

describe("piDisabledReport legacy", () => {
  it("keeps the legacy triage mode and threshold", () => {
    expect(piDisabledReport("triage", 0.3)).toEqual({
      piCoverage: {
        mode: "triage",
        threshold: 0.3,
        eligible: 0,
        selected: 0,
        checked: 0,
        notSelected: 0,
        errors: 0,
        technicalSkipped: 0,
        calls: 0,
      },
      piProvenance: null,
    });
  });
});

describe("buildPiReportData", () => {
  it("pi counters reconcile: excluded read-phase files stay outside selected", () => {
    // spec scan-orchestration-pi: eligible = selected and
    // selected = checked + errors + technicalSkipped. Read-phase
    // exclusions (pure skips and pseudo-groups) are never eligible.
    const data = buildPiReportData({
      scans: PI_REPORT_SCANS,
      excludedPaths: 2,
      config: PI_CONFIG,
      provenance: null,
    });

    expect(data.piCoverage).toEqual({
      mode: "full",
      eligible: 2,
      selected: 2,
      checked: 1,
      notSelected: 0,
      errors: 0,
      technicalSkipped: 1,
      calls: 1,
    });
  });
});

it("counts distinct skipped paths even when another stream flagged the file", () => {
  const flagged = groupScan("hot.ts", { piStatus: "technical-skip" });
  const binary = groupScan("image.png", { skippedReason: "binary", piStatus: "technical-skip" });
  const scans = [flagged, binary, groupScan("checked.ts", { piStatus: "checked" })];
  const files = buildVerdicts(scans, [], [fusedFinding("hot.ts")]);
  expect(files.find((file) => file.path === "hot.ts")?.verdict).toBe("flagged");
  expect(skippedFileCount(scans, ["oss", "agw", "pi"], [])).toBe(2);
});
