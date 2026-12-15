// Runs the REAL `oss` stream (the gitleaks `dir` scan plus the FIO
// worker pool) in-process over a committed recall corpus: no network, no Pi.
// Shared by the offline gate (recall-oss.test.ts) and the comparison with the
// bare scanners (recall-compare.test.ts).

import { performance } from "node:perf_hooks";

import type { ScanConfig, ScanOutcome } from "@codescan/core";
import {
  createNullCacheStore,
  DEFAULT_AGW_CONCURRENCY,
  DEFAULT_FILES_CONCURRENCY,
  DEFAULT_MAX_FILE_BYTES,
  DEFAULT_OSS_CONCURRENCY,
  DEFAULT_PI_CONCURRENCY,
  listTrackedFiles,
  readFileItem,
  runScan,
} from "@codescan/core";
import { createOssDetector } from "@codescan/detectors";

import { CORPUS_DOMAINS } from "../recall-archive/recall-bank.fixture.js";

const ossConfig = (repoDir: string): ScanConfig => ({
  targetDir: repoDir,
  streams: ["oss"],
  maxFileBytes: DEFAULT_MAX_FILE_BYTES,
  concurrency: {
    files: DEFAULT_FILES_CONCURRENCY,
    agw: DEFAULT_AGW_CONCURRENCY,
    pi: DEFAULT_PI_CONCURRENCY,
    oss: DEFAULT_OSS_CONCURRENCY,
  },
  reveal: false,
  cacheEnabled: false,
  configHash: "recall-oss-v1",
});

export const scanOss = async (repoDir: string): Promise<ScanOutcome> => {
  const trackedPaths = new Set((await listTrackedFiles(repoDir)).map((entry) => entry.path));
  const detector = createOssDetector({
    repoRoot: repoDir,
    trackedPaths,
    domains: CORPUS_DOMAINS,
  });
  try {
    return await runScan(ossConfig(repoDir), {
      detectors: [detector],
      discovery: { list: (dir) => listTrackedFiles(dir) },
      fileSource: { read: (entry, opts) => readFileItem(entry, opts) },
      cache: createNullCacheStore(),
      now: () => Date.now(),
      monotonicNow: () => performance.now(),
    });
  } finally {
    await detector.close();
  }
};
