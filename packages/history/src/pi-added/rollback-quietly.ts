import type { DatabaseSync } from "node:sqlite";

/** ROLLBACK after a failed transaction body. SQLite may have rolled back
 * already ("no transaction is active"); the original error is the one worth
 * reporting, so a failing ROLLBACK is swallowed — unless the connection is
 * still inside the transaction afterwards: then both errors are thrown
 * together instead of leaving a connection that holds the write lock. */
export const rollbackQuietly = (
  db: Pick<DatabaseSync, "exec" | "isTransaction">,
  original: unknown,
): void => {
  try {
    db.exec("ROLLBACK");
  } catch (rollbackError) {
    if (db.isTransaction) {
      throw new AggregateError(
        [original, rollbackError],
        "history: ROLLBACK failed and the transaction is still open",
        { cause: rollbackError },
      );
    }
  }
};
