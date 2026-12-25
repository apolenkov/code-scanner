// Tests for grouping options.
import { describe, expect, it } from "vitest";

import { GROUP_VALUES } from "./group-by.js";

describe("group options coverage", () => {
  it("offers every GroupBy value exactly once", () => {
    // The options list is hand-written: a new GroupBy member must not be
    // silently unreachable in the picker.
    const values = ["none", "file", "kind", "detector", "severity", "directory"] as const;
    expect([...GROUP_VALUES].sort((a, b) => a.localeCompare(b))).toEqual(
      [...values].sort((a, b) => a.localeCompare(b)),
    );
    expect(new Set(GROUP_VALUES).size).toBe(GROUP_VALUES.length);
  });
});
