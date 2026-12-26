import type { ScanRecord, ScanRequestSnapshot } from "@codescan/history";

// A fresh record per test. An empty selection leaves ossTools absent for the
// legacy full-stream case; a supplied list represents a subset.
export const ossScanRecord = (selection: Pick<ScanRequestSnapshot, "ossTools">): ScanRecord => ({
  id: "s1",
  targetDir: "/repo",
  headSha: "head",
  startedAt: 1,
  finishedAt: 2,
  status: "completed",
  streams: ["oss"],
  configHash: "cfg",
  reveal: false,
  progressDone: 1,
  progressTotal: 1,
  summary: null,
  request: {
    v: 1,
    streams: ["oss"],
    ...selection,
    maxFileBytes: 1024,
    inputHashes: {
      internalDomains: "d",
      roster: "r",
      customSpecs: "s",
    },
    detectors: ["oss@1"],
  },
  progress: undefined,
  streamState: undefined,
});
