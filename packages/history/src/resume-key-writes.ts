import type { GroupCompleted } from "@codescan/core";
import { parseContentResumeKey } from "@codescan/core";

import type { FileWriteStatements } from "./file-write-statements.js";

/** Keep one resume witness per content SHA and stream. This also removes
 * legacy pathless keys when a path-dependent result replaces them. */
export const persistResumeKeys = (
  statements: FileWriteStatements,
  scanId: string,
  group: GroupCompleted,
  runId: number | undefined,
): void => {
  for (const key of group.resumeKeys) {
    const parts = parseContentResumeKey(key);
    if (parts?.sha256 === group.sha256) {
      const prefix = `${group.sha256}|`;
      statements.deleteOtherResumeKeysForGroup.run(
        scanId,
        prefix,
        `${group.sha256}}`,
        parts.streamKey,
        parts.streamKey,
        key,
      );
    }
    statements.insertDone.run(scanId, key, runId ?? null);
  }
};
