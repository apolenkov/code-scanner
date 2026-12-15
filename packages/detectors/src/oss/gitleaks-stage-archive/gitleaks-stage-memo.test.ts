import { describe, expect, it, vi } from "vitest";

import { createStageCaches } from "./gitleaks-stage-memo.js";

const flushWarnings = async (): Promise<void> => {
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
};

describe("createStageCaches", () => {
  it("memoizes more than ten keys without MaxListenersExceededWarning and misses as undefined", async () => {
    const memo = createStageCaches().sourceDirs;
    const onWarning = vi.fn<(warning: Error) => void>();
    process.on("warning", onWarning);
    try {
      const values = Array.from({ length: 12 }, (_, index) => Promise.resolve(index % 2 === 0));
      values.forEach((value, index) => {
        const key = `dir-${String(index)}`;
        expect(memo.set(key, value)).toBe(value);
        expect(memo.get(key)).toBe(value);
      });
      await flushWarnings();
      const warnings = onWarning.mock.calls.map(
        ([warning]) => `${warning.name}: ${warning.message}`,
      );
      expect(warnings.filter((message) => message.includes("MaxListenersExceededWarning"))).toEqual(
        [],
      );
      expect(memo.get("missing")).toBeUndefined();
    } finally {
      process.off("warning", onWarning);
    }
  });
});
