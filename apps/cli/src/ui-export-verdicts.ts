import type { FileVerdict, Finding } from "@codescan/core";
import type { ConsolidatedFileRow } from "@codescan/history";

import { piFileFields } from "./ui-export-pi.js";

export const verdictsOf = (
  files: readonly ConsolidatedFileRow[],
  findings: readonly Finding[],
): readonly FileVerdict[] => {
  const idsByPath = new Map<string, string[]>();
  for (const finding of findings) {
    for (const path of finding.paths) {
      idsByPath.set(path, [...(idsByPath.get(path) ?? []), finding.id]);
    }
  }
  return files.map((file) => {
    const base = {
      path: file.path,
      findingIds: idsByPath.get(file.path) ?? [],
    };
    const pi = piFileFields(file);
    switch (file.verdict) {
      case "flagged":
        return { ...base, verdict: "flagged", ...pi };
      case "clean":
        return { ...base, verdict: "clean", findingIds: [], ...pi };
      case "error":
        return {
          ...base,
          verdict: "error",
          code: file.errorCode ?? "scan-error",
          ...pi,
        };
      case "skipped":
        return {
          ...base,
          verdict: "skipped",
          reason: file.skipReason ?? "detector-skip",
          ...pi,
        };
    }
  });
};
