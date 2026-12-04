import { describe, expect, it } from "vitest";

import { mergeSummaryUsage } from "./usage-summary.js";

const withUsage = (piCalls: number) => ({
  durationMs: piCalls * 100,
  usage: {
    piCalls,
    piAttempts: piCalls,
    piTokens: { input: piCalls * 10, output: piCalls },
  },
});

describe("mergeSummaryUsage", () => {
  it("keeps accumulated fields when the next summary has no decodable usage", () => {
    const merged = mergeSummaryUsage(withUsage(2), {
      durationMs: 250,
      note: "partial",
    }) as Record<string, unknown>;

    expect(merged.durationMs).toBe(250);
    expect(merged.note).toBe("partial");
    expect((merged.usage as { piCalls: number }).piCalls).toBe(2);
  });

  it("sums usage when both sides carry it", () => {
    const merged = mergeSummaryUsage(withUsage(2), withUsage(3)) as {
      usage: { piCalls: number; piTokens: { input: number } };
    };
    expect(merged.usage.piCalls).toBe(5);
    expect(merged.usage.piTokens.input).toBe(50);
  });

  it("preserves a true permission warning but never copies malformed marker text", () => {
    expect(
      mergeSummaryUsage(
        { cachePermissionsWarning: true },
        { cachePermissionsWarning: false },
      ),
    ).toEqual({ cachePermissionsWarning: true });
    expect(
      mergeSummaryUsage(
        { cachePermissionsWarning: "synthetic-secret" },
        { durationMs: 1 },
      ),
    ).toEqual({ durationMs: 1 });
  });
});
