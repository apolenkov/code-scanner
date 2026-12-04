// OSS tool selection (plan dashboard-history C4/P3): the oss stream is two
// engines — gitleaks (repo-side secrets/domains/markers) and the FIO regex
// pool (person-name). `tools` picks the subset; both is the default. The
// streamKey/canonical config hash live in @codescan/core — this module
// owns only the detector-side subset semantics.
//
// The tool names come from the core domain's shared contract.

import type { OssTool } from "@codescan/core";

/** One oss engine: repo-side gitleaks or the in-process FIO regex pool. */
export type { OssTool } from "@codescan/core";

const ALL_OSS_TOOLS: ReadonlySet<OssTool> = new Set(["gitleaks", "fio"]);

/**
 * Normalizes the tools option into the selected set: undefined → both,
 * duplicates collapse, and an empty or unknown selection throws — a
 * detector configured to run nothing (or a typo'd tool) must fail at
 * construction, not silently skip a stream.
 */
export const resolveOssTools = (
  tools: readonly OssTool[] | undefined,
): ReadonlySet<OssTool> => {
  if (tools === undefined) {
    return new Set(ALL_OSS_TOOLS);
  }
  const selected = new Set(tools);
  if (selected.size === 0) {
    throw new Error(
      "oss detector: tools is empty — pass a subset or omit for both",
    );
  }
  for (const tool of selected) {
    if (!ALL_OSS_TOOLS.has(tool)) {
      throw new Error(`oss detector: unknown tool "${tool}"`);
    }
  }
  return selected;
};
