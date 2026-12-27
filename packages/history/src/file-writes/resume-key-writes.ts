import type { GroupCompleted, OssTool } from "@codescan/core";
import { parseContentResumeKey } from "@codescan/core";

import type { FileWriteStatements } from "./file-write-statements.js";

export interface PersistResumeKeysInput {
  readonly statements: FileWriteStatements;
  readonly scanId: string;
  readonly group: GroupCompleted;
  readonly tools: readonly OssTool[];
  readonly runId: number | undefined;
}

const replaceWitness = (
  { statements, scanId, group }: PersistResumeKeysInput,
  stream: string,
  except: string,
): void => {
  statements.deleteOtherResumeKeysForGroup.run(
    scanId,
    `${group.sha256}|`,
    `${group.sha256}}`,
    stream,
    stream,
    except,
  );
};

// A retry must not short-circuit on a successful run older than an
// error or skip. A subset also invalidates the overlapping full key.
const invalidateUnfinished = (input: PersistResumeKeysInput): void => {
  if (input.group.sha256 === "") return;
  input.group.scan.perStream.forEach((status, stream) => {
    if (status === "checked") return;
    replaceWitness(input, stream, "");
    if (stream === "oss") {
      input.tools.forEach((tool) => {
        replaceWitness(input, `oss:${tool}`, "");
      });
    }
  });
};

/** Keep one resume witness per content SHA and stream. This also removes
 * legacy pathless keys when a path-dependent result replaces them. */
export const persistResumeKeys = (input: PersistResumeKeysInput): void => {
  invalidateUnfinished(input);
  input.group.resumeKeys.forEach((key) => {
    const parts = parseContentResumeKey(key);
    if (parts?.sha256 === input.group.sha256) {
      replaceWitness(input, parts.streamKey, key);
    }
    input.statements.insertDone.run(input.scanId, key, input.runId ?? null);
  });
};
