import { describe, expect, it } from "vitest";

import { CentralHistoryError } from "./central-lease.js";

const detailOf = (cause: unknown): string | undefined =>
  new CentralHistoryError("unavailable", cause).detail;

describe("CentralHistoryError.detail", () => {
  it("keeps only the first line, capped at 200 characters", () => {
    const detail = detailOf(new Error(`${"x".repeat(300)}\nsecond`));
    expect(detail).toHaveLength(200);
    expect(detail).not.toContain("second");
  });

  it("prefixes an errno code that the message does not mention", () => {
    const cause = Object.assign(new Error("permission denied"), {
      code: "EACCES",
    });
    expect(detailOf(cause)).toBe("EACCES: permission denied");
  });

  it("does not repeat a code the message already carries", () => {
    const cause = Object.assign(new Error("EACCES: permission denied"), {
      code: "EACCES",
    });
    expect(detailOf(cause)).toBe("EACCES: permission denied");
  });

  it("never stringifies a non-error cause", () => {
    expect(detailOf({ secret: "value" })).toBe("non-error failure");
    expect(detailOf(undefined)).toBeUndefined();
  });
});
