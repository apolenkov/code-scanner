import { describe, expect, it } from "vitest";

import { completedGroup } from "./ui-fixtures.js";

describe("completedGroup", () => {
  it("derives resume keys from the checked streams", () => {
    const sha256 = "b".repeat(64);
    const group = completedGroup({
      sha256,
      perStream: [["oss", "checked"]],
    });

    // A fixture that reports `oss` as checked must not hand out a `agw`
    // resume key: the inconsistency would silently weaken UI tests.
    expect(group.resumeKeys).toHaveLength(1);
    expect(group.resumeKeys[0]?.startsWith(`${sha256}|oss`)).toBe(true);
  });

  it("emits no resume key for a stream that was skipped", () => {
    const group = completedGroup({ perStream: [["agw", "skipped"]] });
    expect(group.resumeKeys).toEqual([]);
  });
});
