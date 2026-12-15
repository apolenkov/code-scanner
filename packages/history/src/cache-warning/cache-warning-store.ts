import type { DatabaseSync } from "node:sqlite";

import type { RunLock } from "../row-codecs/run-lock.js";
import { inWriteTransaction } from "../row-codecs/run-lock.js";

export const createCacheWarningApi = (
  db: DatabaseSync,
  lock: RunLock,
): {
  readonly recordCachePermissionsWarning: (scanId: string, owner: string) => boolean;
} => ({
  recordCachePermissionsWarning: (scanId: string, owner: string): boolean =>
    inWriteTransaction(db, () => {
      if (!lock.owns(owner, scanId)) return false;
      return (
        db
          .prepare(
            "UPDATE scans SET summary_json = json_set(COALESCE(summary_json, '{}'), '$.cachePermissionsWarning', json('true')) WHERE id = ?",
          )
          .run(scanId).changes > 0
      );
    }),
});
