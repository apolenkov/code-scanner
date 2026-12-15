// Shared default scan composition for the e2e harness and recall scanner.

import type { ScanConcurrency, ScanDeps } from "@codescan/core";
import {
  createNullCacheStore,
  DEFAULT_AGW_CONCURRENCY,
  DEFAULT_FILES_CONCURRENCY,
  DEFAULT_OSS_CONCURRENCY,
  DEFAULT_PI_CONCURRENCY,
  listTrackedFiles,
  readFileItem,
} from "@codescan/core";

/** Production default concurrency lanes. */
export const defaultScanConcurrency = (): ScanConcurrency => ({
  files: DEFAULT_FILES_CONCURRENCY,
  agw: DEFAULT_AGW_CONCURRENCY,
  pi: DEFAULT_PI_CONCURRENCY,
  oss: DEFAULT_OSS_CONCURRENCY,
});

/** Default discovery, file source and null cache for e2e scans. */
export const defaultScanRuntime = (): Pick<ScanDeps, "discovery" | "fileSource" | "cache"> => ({
  discovery: { list: (dir) => listTrackedFiles(dir) },
  fileSource: { read: (entry, opts) => readFileItem(entry, opts) },
  cache: createNullCacheStore(),
});
