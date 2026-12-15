import type { Finding, SkipReason } from "@codescan/core";
import type { ViewerFile } from "@codescan/viewer";

import type { ApiFileRow } from "../../api/types.js";

// Keep this boundary check local: importing core's runtime barrel pulls Node
// adapters into the browser bundle. The exhaustive Record does the drift
// check instead — a new reason in core's union fails this file at typecheck.
const KNOWN_SKIP_REASONS: Readonly<Record<SkipReason, true>> = {
  binary: true,
  "detector-skip": true,
  encoding: true,
  missing: true,
  "pi-not-selected": true,
  size: true,
  symlink: true,
  submodule: true,
  untracked: true,
};

const VALID_SKIP_REASONS: ReadonlySet<string> = new Set(Object.keys(KNOWN_SKIP_REASONS));

const isSkipReason = (value: string): value is SkipReason => VALID_SKIP_REASONS.has(value);

const skipReasonFor = (value: string | undefined): SkipReason => {
  if (value === undefined) {
    throw new TypeError("skipped API file row is missing skipReason");
  }
  if (!isSkipReason(value)) {
    throw new TypeError("skipped API file row has an unknown skipReason");
  }
  return value;
};

type PathPair = readonly [string, string];

const findingIdsByPath = (
  findings: readonly Finding[],
): ReadonlyMap<string, readonly PathPair[]> => {
  const pairs = findings.flatMap((finding) =>
    finding.paths.map((path) => [path, finding.id] as const),
  );
  return Map.groupBy(pairs, ([path]) => path);
};

const idsForPath = (
  byPath: ReadonlyMap<string, readonly PathPair[]>,
  path: string,
): readonly string[] => (byPath.get(path) ?? []).map(([, id]) => id);

/** Convert the history wire row before passing it to viewer-style catalog components. */
export const toViewerFileVerdicts = (
  rows: readonly ApiFileRow[],
  findings: readonly Finding[],
): readonly ViewerFile[] => {
  const byPath = findingIdsByPath(findings);
  return rows.map((row) => mapFileRow(row, idsForPath(byPath, row.path)));
};

const rowCommon = (row: ApiFileRow) => ({
  path: row.path,
  sha256: row.sha256,
  ...(row.piStatus === undefined ? {} : { piStatus: row.piStatus }),
  ...(row.piReason === undefined ? {} : { piReason: row.piReason }),
  ...(row.piSelectionReason === undefined ? {} : { piSelectionReason: row.piSelectionReason }),
});

const mapFileRow = (row: ApiFileRow, findingIds: readonly string[]): ViewerFile => {
  const common = rowCommon(row);
  switch (row.verdict) {
    case "flagged":
      return { ...common, verdict: "flagged", findingIds };
    case "clean":
      return { ...common, verdict: "clean", findingIds: [] };
    case "error":
      return {
        ...common,
        verdict: "error",
        code: row.errorCode ?? "unknown",
        findingIds,
      };
    case "skipped":
      return {
        ...common,
        verdict: "skipped",
        reason: skipReasonFor(row.skipReason),
        findingIds,
      };
    default:
      // `row.verdict` narrows to never statically, but a foreign payload can
      // still carry anything — fail closed instead of leaking undefined.
      throw new TypeError(`API file row ${row.path} has an unknown verdict`);
  }
};
