import type { HistoryStore } from "@codescan/history";
import { openHistory } from "@codescan/history";
import { afterEach, describe, expect, it } from "vitest";

import { completedGroup, scanInput } from "../../test-utils/ui-api/ui-fixtures.js";
import { createMutableArray } from "./mutable-collections.js";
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

describe("planned scan paths", () => {
  caseStep0001();
  caseStep0002();
  caseStep0003();
});

function caseStep0001(): void {
  it("reads the frozen inventory including paths not dispatched yet", () => {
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
  });
}

function caseStep0002(): void {
  it("distinguishes an unknown scan from an absent or empty manifest", () => {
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
  });
}

function caseStep0003(): void {
  it.each([50_000, 50_001])("caps %i planned paths at 50,000", (count) => {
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
  });
}
