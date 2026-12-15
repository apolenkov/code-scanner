import { DatabaseSync } from "node:sqlite";

import { expect, it } from "vitest";

import { inWriteTransaction } from "./run-lock.js";

it("rethrows the original error when SQLite already rolled the transaction back", () => {
  const db = new DatabaseSync(":memory:");
  const original = new Error("original failure");
  try {
    expect(() =>
      inWriteTransaction(db, () => {
        db.exec("ROLLBACK");
        throw original;
      }),
    ).toThrow(original);
  } finally {
    db.close();
  }
});
