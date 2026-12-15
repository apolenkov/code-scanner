import { describe, expect, it } from "vitest";

import { ApiError } from "../../api/http-api/http-api.js";
import { contextErrorCopy } from "./context-errors.js";

const testCase1 = (): void => {
  const copy = contextErrorCopy(
    ApiError({ code: "context-refused", message: "refused", status: 422 }),
    where,
  );
  expect(copy.headline).toMatch(/never displayed here/);
  expect(copy.headline).toContain("docs/CONTEXT.md:433");
  expect(copy.refused).toBe(true);
  expect(copy.retryable).toBe(false);
};

const testCase2 = (): void => {
  expect(copyOf("context-mismatch", 409)).toMatch(/differs from what was scanned.*Rescan/);
  expect(copyOf("context-mismatch", 409)).toContain("a1b2c3d");
  expect(copyOf("not-found", 404)).toMatch(/not in scan commit/);
};

const testCase3 = (): void => {
  expect(copyOf("context-too-large", 422)).toMatch(/over 1 MB.*L433/);
  expect(copyOf("context-binary", 422)).toMatch(/Binary file/);
};

const testCase4 = (): void => {
  const busy = contextErrorCopy(
    ApiError({ code: "context-busy", message: "busy", status: 503 }),
    where,
  );
  expect(busy.retryable).toBe(true);
  expect(copyOf("rate-limited", 429)).toMatch(/Wait a minute/);
  const limited = contextErrorCopy(
    ApiError({ code: "rate-limited", message: "limited", status: 429 }),
    where,
  );
  expect(limited.retryable).toBe(false);
};

const testCase5 = (): void => {
  const copy = contextErrorCopy(
    ApiError({ code: "network-error", message: "down", status: 0 }),
    where,
  );
  expect(copy.headline.length).toBeGreaterThan(0);
  expect(copy.retryable).toBe(false);
};

const where = {
  path: "docs/CONTEXT.md",
  line: 433,
  headSha: "a1b2c3d",
} as const;

const copyOf = (code: string, status: number): string =>
  contextErrorCopy(ApiError({ code: code, message: code, status: status }), where).headline;

describe("contextErrorCopy", () => {
  it("refuses secret files without showing text", testCase1);

  it("names the scan commit on mismatch and on missing files", testCase2);

  it("points at the editor for oversized and binary files", testCase3);

  it("offers a retry only for temporarily unavailable context", testCase4);

  it("treats a non-error failure as unavailable, not as a crash", testCase5);
});
