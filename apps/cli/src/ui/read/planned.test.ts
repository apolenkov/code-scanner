import type { HistoryStore } from "@codescan/history";
import { openHistory } from "@codescan/history";
import { afterEach, describe, expect, it } from "vitest";

import { createMutableArray } from "../../state/mutable-collections.js";
import { completedGroup, scanInput } from "../../test-utils/ui/ui-fixtures.js";
import { readPlanned } from "./planned.js";

const stores = createMutableArray<HistoryStore>();

const fixture = (): HistoryStore => {
  const store = openHistory(":memory:");
  stores.push(store);
  store.openScan(scanInput());
  return store;
};

afterEach(() => {
  stores.splice(0).forEach((store) => {
    store.close();
  });
});

const expectFrozenInventory = (): void => {
  const store = fixture();
  store.recordManifest("scan-1", [
    { path: "src/pending.ts", mode: 0o10_0644 },
    { path: "src/done.ts", mode: 0o10_0644 },
  ]);
  store.recordGroup("scan-1", completedGroup({ paths: ["src/done.ts"] }));
  expect(readPlanned(store, "scan-1")).toEqual({
    paths: ["src/done.ts", "src/pending.ts"],
    truncated: false,
  });
};

const expectUnknownAndEmptyScans = (): void => {
  const store = fixture();
  expect(() => readPlanned(store, "unknown")).toThrow(
    expect.objectContaining({ code: "not-found", status: 404 }),
  );
  expect(readPlanned(store, "scan-1")).toEqual({
    paths: [],
    truncated: false,
  });
  store.recordManifest("scan-1", []);
  expect(readPlanned(store, "scan-1")).toEqual({
    paths: [],
    truncated: false,
  });
};

const expectCappedPlannedPaths = (count: number): void => {
  const store = fixture();
  store.recordManifest(
    "scan-1",
    Array.from({ length: count }, (_, index) => ({
      path: `src/${String(index).padStart(5, "0")}.ts`,
      mode: 0o10_0644,
    })),
  );
  const result = readPlanned(store, "scan-1");
  expect(result.paths).toHaveLength(50_000);
  expect(result.paths[0]).toBe("src/00000.ts");
  expect(result.paths.at(-1)).toBe("src/49999.ts");
  expect(result.truncated).toBe(count > 50_000);
};

describe("planned scan paths", () => {
  it("reads the frozen inventory including paths not dispatched yet", expectFrozenInventory);

  it("distinguishes an unknown scan from an absent or empty manifest", expectUnknownAndEmptyScans);

  it.each([50_000, 50_001])("caps %i planned paths at 50,000", expectCappedPlannedPaths);
});
