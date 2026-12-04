import type { DetectorId } from "@codescan/core";
import type { GroupStreamStatus } from "@codescan/history";
import { openHistory } from "@codescan/history";
import { afterEach, describe, expect, it } from "vitest";

import { completedGroup, scanInput } from "./test-utils/ui-fixtures.js";
import { buildScanDetail, uiReadStoreFrom } from "./ui-read.js";

const stores: ReturnType<typeof openHistory>[] = [];
const openStore = (streams: readonly DetectorId[]) => {
  const store = openHistory(":memory:");
  stores.push(store);
  store.openScan(scanInput({ streams }));
  return store;
};
const detailOf = (store: ReturnType<typeof openHistory>) => {
  const record = store.getScan("scan-1");
  if (record === undefined) throw new Error("expected scan row");
  return buildScanDetail(uiReadStoreFrom(store), undefined, record);
};
afterEach(() => {
  for (const store of stores.splice(0)) store.close();
});

describe("checked-by-all detail contract", () => {
  it("counts the path intersection rather than equal individual totals", () => {
    const store = openStore(["agw", "oss"]);
    store.recordGroup("scan-1", completedGroup({ paths: ["a.ts"] }));
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["b.ts"],
        sha256: "b".repeat(64),
        perStream: [["oss", "checked"]],
      }),
    );
    expect(detailOf(store)).toMatchObject({
      checkedByAll: 0,
      coverage: { agw: { checked: 1 }, oss: { checked: 1 } },
    });
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["a.ts"],
        perStream: [["oss", "checked"]],
      }),
    );
    expect(detailOf(store)).toMatchObject({ checkedByAll: 1 });
  });

  it.each<GroupStreamStatus>(["error", "skipped"])(
    "excludes %s paths without dropping their participating stream",
    (status) => {
      const store = openStore(["agw", "oss"]);
      store.recordGroup(
        "scan-1",
        completedGroup({
          perStream: [
            ["agw", "checked"],
            ["oss", status],
          ],
        }),
      );
      store.finishScan("scan-1", "completed", null, 2000);
      expect(detailOf(store)).toMatchObject({ checkedByAll: 0 });
    },
  );

  it("includes coverage streams beyond the saved selected list", () => {
    const store = openStore(["agw"]);
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["a.ts"],
        perStream: [
          ["agw", "checked"],
          ["oss", "checked"],
        ],
      }),
    );
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: ["b.ts"],
        sha256: "b".repeat(64),
      }),
    );
    expect(detailOf(store)).toMatchObject({ checkedByAll: 1 });
  });

  it("counts every path beyond the catalog cap, including equal-content paths", () => {
    const store = openStore(["agw", "oss"]);
    store.recordGroup(
      "scan-1",
      completedGroup({
        paths: Array.from({ length: 20_001 }, (_, i) => `src/file-${i}.ts`),
        perStream: [
          ["agw", "checked"],
          ["oss", "checked"],
        ],
      }),
    );
    expect(detailOf(store)).toMatchObject({ checkedByAll: 20_001 });
  });

  it("returns zero when no streams participate", () => {
    expect(detailOf(openStore([]))).toMatchObject({ checkedByAll: 0 });
  });
});
