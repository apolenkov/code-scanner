import type { FileVerdict, Finding } from "@codescan/core";
import type { ConsolidatedFileRow } from "@codescan/history";

import { piFileFields } from "./export-pi.js";

type IdsByPath = ReadonlyMap<string, readonly string[]>;

const findingIdsByPath = (findings: readonly Finding[]): IdsByPath => {
  const pairs = findings.flatMap((finding) =>
    finding.paths.map((path) => [path, finding.id] as const),
  );
  return new Map(
    Array.from(
      Map.groupBy(pairs, ([path]) => path),
      ([path, group]) => [path, group.map(([, id]) => id)],
    ),
  );
};

const verdictOfFile = (file: ConsolidatedFileRow, idsByPath: IdsByPath): FileVerdict => {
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
};

export const verdictsOf = (
  files: readonly ConsolidatedFileRow[],
  findings: readonly Finding[],
): readonly FileVerdict[] => {
  const idsByPath = findingIdsByPath(findings);
  return files.map((file) => verdictOfFile(file, idsByPath));
};
