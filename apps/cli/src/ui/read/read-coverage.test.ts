import { type GroupCompleted, settledCoverage } from "@codescan/core";
import type { HistoryStore } from "@codescan/history";
import { openHistory } from "@codescan/history";
import { afterEach, beforeEach, expect, it } from "vitest";

import { createStateCell, setCell } from "../../state/state-cell.js";
import { completedGroup, scanInput } from "../../test-utils/ui/ui-fixtures.js";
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

const openSkippedWithoutPi = (store: HistoryStore) => {
  store.openScan(scanInput({ id: "without-pi", streams: ["oss"] }));
  const base = completedGroup({ perStream: [["oss", "skipped"]] });
  store.recordGroup("without-pi", {
    ...base,
    scan: {
      ...base.scan,
      group: { ...base.scan.group, skippedReason: "binary" },
    },
  });
  return store.files("without-pi");
};

const store = createStateCell<HistoryStore>(undefined as unknown as HistoryStore);

beforeEach(() => {
  setCell(store, openHistory(":memory:"));
});

afterEach(() => {
  store.get().close();
});

it("reports pi skipped for a pseudo-group only after a run with pi", () => {
  store.get().openScan(scanInput({ id: "with-pi", streams: ["oss", "pi"] }));
  store.get().recordGroup("with-pi", pseudoGroup());
  const withPi = store.get().files("with-pi");
  expect(withPi[0]?.streams.get("pi")).toBe("skipped");
  expect(coverageFromFiles(withPi).pi).toEqual({
    checked: 0,
    skipped: 1,
    errors: 0,
  });

  // A run without Pi states no Pi exclusion on its groups.
  const withoutPi = openSkippedWithoutPi(store.get());
  expect(withoutPi[0]?.streams.has("pi")).toBe(false);
  expect(coverageFromFiles(withoutPi)).not.toHaveProperty("pi");
});

it("keeps a stream skipped on its own when a later read of the file failed", () => {
  store.get().openScan(scanInput({ streams: ["oss", "pi"] }));
  const base = completedGroup({ perStream: [["oss", "error"]] });
  store.get().recordGroup("scan-1", {
    ...base,
    scan: {
      ...base.scan,
      errorCode: "file-read-failed",
      piStatus: "technical-skip",
      piReason: "file-excluded",
    },
  });
  const coverage = coverageFromFiles(store.get().files("scan-1"));
  expect(coverage.oss).toEqual({ checked: 0, skipped: 0, errors: 1 });
  expect(coverage.pi).toEqual({ checked: 0, skipped: 1, errors: 0 });
});

it("counts an unreadable file as an error but a symlink as skipped", () => {
  store.get().openScan(scanInput({ streams: ["oss"] }));
  store.get().recordReadVerdicts("scan-1", [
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
  expect(coverageFromFiles(store.get().files("scan-1")).oss).toEqual({
    checked: 0,
    skipped: 1,
    errors: 1,
  });
});

it("counts waiting files in coverage and keeps settled progress at zero after a stop", () => {
  const file = {
    path: "a.ts",
    sha256: "hash",
    verdict: "skipped" as const,
    skipReason: undefined,
    errorCode: undefined,
    streams: new Map([["oss", "skipped"]] as const),
  };
  const perStream = coverageFromFiles([file]);
  expect(perStream.oss).toEqual({ checked: 0, skipped: 1, errors: 0 });
  const gates = { oss: { state: "awaiting-finish", pendingFiles: 1, errors: 0 } } as const;
  expect(settledCoverage({ perStream, gates }, 1).oss).toEqual({
    checked: 0,
    skipped: 0,
    errors: 0,
  });
});
