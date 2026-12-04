import { describe, expect, it } from "vitest";

import { ApiError } from "../api/http-api.js";
import { contextErrorCopy } from "./context-errors.js";

const where = {
  path: "docs/CONTEXT.md",
  line: 433,
  headSha: "a1b2c3d",
} as const;

const copyOf = (code: string, status: number): string =>
  contextErrorCopy(new ApiError(code, code, status), where).headline;

describe("contextErrorCopy", () => {
  it("refuses secret files without showing text", () => {
    const copy = contextErrorCopy(
      new ApiError("context-refused", "refused", 422),
      where,
    );
    expect(copy.headline).toMatch(/never displayed here/);
    expect(copy.headline).toContain("docs/CONTEXT.md:433");
    expect(copy.refused).toBe(true);
    expect(copy.retryable).toBe(false);
  });

  it("names the scan commit on mismatch and on missing files", () => {
    expect(copyOf("context-mismatch", 409)).toMatch(
      /differs from what was scanned.*Rescan/,
    );
    expect(copyOf("context-mismatch", 409)).toContain("a1b2c3d");
    expect(copyOf("not-found", 404)).toMatch(/not in scan commit/);
  });

  it("points at the editor for oversized and binary files", () => {
    expect(copyOf("context-too-large", 422)).toMatch(/over 1 MB.*L433/);
    expect(copyOf("context-binary", 422)).toMatch(/Binary file/);
  });

  it("offers a retry only for temporarily unavailable context", () => {
    const busy = contextErrorCopy(
      new ApiError("context-busy", "busy", 503),
      where,
    );
    expect(busy.retryable).toBe(true);
    expect(copyOf("rate-limited", 429)).toMatch(/Wait a minute/);
    const limited = contextErrorCopy(
      new ApiError("rate-limited", "limited", 429),
      where,
    );
    expect(limited.retryable).toBe(false);
  });

  it("treats a non-error failure as unavailable, not as a crash", () => {
    const copy = contextErrorCopy(
      new ApiError("network-error", "down", 0),
      where,
    );
    expect(copy.headline.length).toBeGreaterThan(0);
    expect(copy.retryable).toBe(false);
  });
});
