// Keys removed by ADR 0009 (`piMode`, `piTriageThreshold`): still parsed so
// an explicit `--config` naming them fails with exit 2 and the key name
// instead of "unknown key". Their own module — the main parser is at its
// file budget.

import type { ScanFileConfig } from "../../application/safe-diagnostic/scan-config.js";
import { badConfig } from "./config-file.error.js";

const bad = badConfig;

export const piModeField = (raw: Record<string, unknown>): ScanFileConfig["piMode"] => {
  const value = raw.piMode;
  if (value === undefined) {
    return undefined;
  }
  return value === "full" || value === "triage"
    ? value
    : bad("piMode", 'must be "full" or "triage"');
};

export const piTriageThresholdField = (raw: Record<string, unknown>): number | undefined => {
  const value = raw.piTriageThreshold;
  if (value === undefined) {
    return undefined;
  }
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1
    ? value
    : bad("piTriageThreshold", "must be a score in [0, 1]");
};
