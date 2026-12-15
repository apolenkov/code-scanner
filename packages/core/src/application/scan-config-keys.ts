import type { ScanFileConfig } from "./safe-diagnostic/scan-config.js";

/** Every key accepted at the root of code-scanner.config.json. */
export const SCAN_CONFIG_ROOT_KEYS = [
  "schemaVersion",
  "streams",
  "concurrency",
  "maxFileBytes",
  "maskEdge",
  "cache",
  "domainsFile",
  "namesFile",
  "piMaxFiles",
  "piBatch",
  "piBatchMaxFiles",
  "piBatchMaxInputTokens",
  "piWindowTokens",
  "piThinking",
  "piMode",
  "piTriageThreshold",
  "fioTaskTimeoutMs",
  "out",
  "laya",
  "pi",
  "customDetectors",
] as const satisfies readonly (keyof ScanFileConfig)[];
