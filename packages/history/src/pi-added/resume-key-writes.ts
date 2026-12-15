import type { GroupCompleted } from "@codescan/core";
import { parseContentResumeKey } from "@codescan/core";

import type { FileWriteStatements } from "../cache-warning/file-write-statements.js";

export interface PersistResumeKeysInput {
  readonly statements: FileWriteStatements;
  readonly scanId: string;
  readonly group: GroupCompleted;
  readonly runId: number | undefined;
}

/** Keep one resume witness per content SHA and stream. This also removes
 * legacy pathless keys when a path-dependent result replaces them. */
export const persistResumeKeys = (input: PersistResumeKeysInput): void => {
  input.group.resumeKeys.forEach((key) => {
    const parts = parseContentResumeKey(key);
    if (parts?.sha256 === input.group.sha256) {
      const prefix = `${input.group.sha256}|`;
      input.statements.deleteOtherResumeKeysForGroup.run(
        input.scanId,
        prefix,
        `${input.group.sha256}}`,
        parts.streamKey,
        parts.streamKey,
        key,
      );
    }
    input.statements.insertDone.run(input.scanId, key, input.runId ?? null);
  });
};
