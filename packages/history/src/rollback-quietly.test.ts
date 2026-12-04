import { describe, expect, it } from "vitest";

import { rollbackQuietly } from "./rollback-quietly.js";

const failing = (isTransaction: boolean) => ({
  isTransaction,
  exec: (): void => {
    throw new Error("cannot rollback");
  },
});

describe("rollbackQuietly", () => {
  it("swallows a failing ROLLBACK once the transaction is gone", () => {
    expect(() => {
      rollbackQuietly(failing(false), new Error("original"));
    }).not.toThrow();
  });

  it("throws both errors when the connection is still inside the transaction", () => {
    const original = new Error("original");

    const thrown: unknown = (() => {
      try {
        rollbackQuietly(failing(true), original);
      } catch (error) {
        return error;
      }
      return undefined;
    })();

    expect(thrown).toBeInstanceOf(AggregateError);
    expect((thrown as AggregateError).errors[0]).toBe(original);
  });
});
