import { describe, expect, it, vi } from "vitest";

import {
  DEFAULT_RETRY_ATTEMPTS,
  MAX_RETRY_ATTEMPTS,
  parseRetryAttempts,
} from "./retry-attempts.js";

describe("parseRetryAttempts", () => {
  caseStep0001();
  caseStep0002();
});

function caseStep0001(): void {
  it("defaults when missing or blank", () => {
    const warn = vi.fn();
    expect(parseRetryAttempts(undefined, warn)).toBe(DEFAULT_RETRY_ATTEMPTS);
    expect(parseRetryAttempts("", warn)).toBe(DEFAULT_RETRY_ATTEMPTS);
    expect(parseRetryAttempts("  ", warn)).toBe(DEFAULT_RETRY_ATTEMPTS);
    expect(warn).not.toHaveBeenCalled();
  });
  it("accepts plain integers and zero", () => {
    expect(parseRetryAttempts("0")).toBe(0);
    expect(parseRetryAttempts("3")).toBe(3);
    expect(parseRetryAttempts("5")).toBe(MAX_RETRY_ATTEMPTS);
  });
  it("clamps above the maximum with one warning", () => {
    const warn = vi.fn();
    expect(parseRetryAttempts("9", warn)).toBe(MAX_RETRY_ATTEMPTS);
    expect(warn).toHaveBeenCalledTimes(1);
  });
}

function caseStep0002(): void {
  it("falls back to the default with one warning on garbage", () => {
    ["-1", "2.5", "0x2", "1e2", "two", "2 rounds"].forEach((raw) => {
      {
        const warn = vi.fn();
        expect(parseRetryAttempts(raw, warn)).toBe(DEFAULT_RETRY_ATTEMPTS);
        expect(warn).toHaveBeenCalledTimes(1);
      }
    });
  });
}
