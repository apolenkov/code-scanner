import type { GroupCompleted } from "@codescan/core";
import { openHistory } from "@codescan/history";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { completedGroup, scanInput } from "../test-utils/ui-fixtures.js";
import { coverageFromFiles } from "./read-coverage.js";

const pseudoGroup = (): GroupCompleted => {
  const base = completedGroup({ perStream: [["oss", "skipped"]] });
  return {
    ...base,
    scan: {
      ...base.scan,
      piStatus: "technical-skip",
      piReason: "file-excluded",
      group: { ...base.scan.group, skippedReason: "binary" },
    },
  };
};

describe("coverageFromFiles", () => {
  let store: ReturnType<typeof openHistory>;

  beforeEach(() => {
    store = openHistory(":memory:");
  });

  afterEach(() => {
    store.close();
  });

  it("reports pi skipped for a pseudo-group only after a run with pi", () => {
    store.openScan(scanInput({ id: "with-pi", streams: ["oss", "pi"] }));
    store.recordGroup("with-pi", pseudoGroup());
    const withPi = store.files("with-pi");
    expect(withPi[0]?.streams.get("pi")).toBe("skipped");
    expect(coverageFromFiles(withPi).pi).toEqual({
      checked: 0,
      skipped: 1,
      errors: 0,
    });

    // A run without Pi states no Pi exclusion on its groups.
    store.openScan(scanInput({ id: "without-pi", streams: ["oss"] }));
    const base = completedGroup({ perStream: [["oss", "skipped"]] });
    store.recordGroup("without-pi", {
      ...base,
      scan: {
        ...base.scan,
        group: { ...base.scan.group, skippedReason: "binary" },
      },
    });
    const withoutPi = store.files("without-pi");
    expect(withoutPi[0]?.streams.has("pi")).toBe(false);
    expect(coverageFromFiles(withoutPi)).not.toHaveProperty("pi");
  });

  it("keeps a stream skipped on its own when a later read of the file failed", () => {
    store.openScan(scanInput({ streams: ["oss", "pi"] }));
    const base = completedGroup({ perStream: [["oss", "error"]] });
    store.recordGroup("scan-1", {
      ...base,
      scan: {
        ...base.scan,
        errorCode: "file-read-failed",
        piStatus: "technical-skip",
        piReason: "file-excluded",
      },
    });
    const coverage = coverageFromFiles(store.files("scan-1"));
    expect(coverage.oss).toEqual({ checked: 0, skipped: 0, errors: 1 });
    expect(coverage.pi).toEqual({ checked: 0, skipped: 1, errors: 0 });
  });

  it("counts an unreadable file as an error but a symlink as skipped", () => {
    store.openScan(scanInput({ streams: ["oss"] }));
    store.recordReadVerdicts("scan-1", [
      {
        path: "src/unreadable.ts",
        verdict: "error",
        code: "file-read-failed",
        findingIds: [],
      },
      {
        path: "src/symlink.ts",
        verdict: "skipped",
        reason: "detector-skip",
        findingIds: [],
      },
    ]);
    expect(coverageFromFiles(store.files("scan-1")).oss).toEqual({
      checked: 0,
      skipped: 1,
      errors: 1,
    });
  });
});
