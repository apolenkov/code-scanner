import { it } from "vitest";

import type {
  SplitStep0006Context,
  SplitStep0008Context,
  SplitStep0010Context,
  SplitStep0012Context,
  SplitStep0014Context,
  SplitStep0016Context,
  SplitStep0018Context,
  SplitStep0020Context,
  SplitStep0022Context,
  SplitStep0024Context,
  SplitStep0026Context,
  SplitStep0028Context,
} from "./helper-1.fixture.js";
import { splitStep0003, splitStep0004, splitStep0005 } from "./helper-1.fixture.js";

function splitStep0006(splitContext: SplitStep0006Context): void {
  const { store, owner, buildScanDetail, uiReadStoreFrom } = splitContext;
  store.updateProgress(
    "scan-1",
    1,
    3,
    owner,
    JSON.stringify({
      perStream: { agw: { checked: 1, skipped: 0, errors: 0 } },
      streamActivity: { agw: 2000 },
    }),
  );
  splitStep0003(store, buildScanDetail, uiReadStoreFrom);
}

function splitStep0008(splitContext: SplitStep0008Context): void {
  const { store, owner, buildScanDetail, uiReadStoreFrom } = splitContext;
  splitStep0006({ store, owner, buildScanDetail, uiReadStoreFrom });
}

function splitStep0010(splitContext: SplitStep0010Context): void {
  const { store, owner, buildScanDetail, uiReadStoreFrom } = splitContext;
  splitStep0008({ store, owner, buildScanDetail, uiReadStoreFrom });
}

function splitStep0012(splitContext: SplitStep0012Context): void {
  const { store, owner, buildScanDetail, uiReadStoreFrom } = splitContext;
  splitStep0010({ store, owner, buildScanDetail, uiReadStoreFrom });
}

function splitStep0014(splitContext: SplitStep0014Context): void {
  const { store, owner, buildScanDetail, uiReadStoreFrom } = splitContext;
  splitStep0012({ store, owner, buildScanDetail, uiReadStoreFrom });
}

function splitStep0015(): void {
  splitStep0005();
}

function splitStep0016(splitContext: SplitStep0016Context): void {
  const { store, owner, buildScanDetail, uiReadStoreFrom } = splitContext;
  splitStep0014({ store, owner, buildScanDetail, uiReadStoreFrom });
}

function splitStep0017(): void {
  splitStep0015();
}

function splitStep0018(splitContext: SplitStep0018Context): void {
  const { store, owner, buildScanDetail, uiReadStoreFrom } = splitContext;
  splitStep0016({ store, owner, buildScanDetail, uiReadStoreFrom });
}

function splitStep0019(): void {
  splitStep0017();
}

function splitStep0020(splitContext: SplitStep0020Context): void {
  const { store, owner, buildScanDetail, uiReadStoreFrom } = splitContext;
  splitStep0018({ store, owner, buildScanDetail, uiReadStoreFrom });
}

function splitStep0021(): void {
  splitStep0019();
}

function splitStep0022(splitContext: SplitStep0022Context): void {
  const { store, owner, buildScanDetail, uiReadStoreFrom } = splitContext;
  splitStep0020({ store, owner, buildScanDetail, uiReadStoreFrom });
}

function splitStep0023(): void {
  splitStep0021();
}

function splitStep0024(splitContext: SplitStep0024Context): void {
  const { store, owner, buildScanDetail, uiReadStoreFrom } = splitContext;
  splitStep0022({ store, owner, buildScanDetail, uiReadStoreFrom });
}

function splitStep0025(): void {
  splitStep0023();
}

function splitStep0026(splitContext: SplitStep0026Context): void {
  const { store, owner, buildScanDetail, uiReadStoreFrom } = splitContext;
  splitStep0024({ store, owner, buildScanDetail, uiReadStoreFrom });
}

function splitStep0027(): void {
  splitStep0025();
}

function splitStep0028(splitContext: SplitStep0028Context): void {
  const { store, owner, buildScanDetail, uiReadStoreFrom } = splitContext;
  splitStep0026({ store, owner, buildScanDetail, uiReadStoreFrom });
}

function splitStep0029(): void {
  splitStep0027();
}

interface SplitStep0030Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly owner: string;
  readonly buildScanDetail: (
    store: import("../../cache-warning/dto.js").UiReadStore,
    runManager: import("../../resume/run-operations.js").RunManager | undefined,
    record: import("@codescan/history").ScanRecord,
  ) => import("../../cache-warning/dto.js").ApiScanDetail;
  readonly uiReadStoreFrom: (
    store: import("@codescan/history").HistoryStore,
  ) => import("../../cache-warning/dto.js").UiReadStore;
}

function splitStep0030(splitContext: SplitStep0030Context): void {
  const { store, owner, buildScanDetail, uiReadStoreFrom } = splitContext;
  splitStep0028({ store, owner, buildScanDetail, uiReadStoreFrom });
}

function splitStep0031(): void {
  splitStep0029();
}

interface SplitStep0032Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly owner: string;
  readonly buildScanDetail: (
    store: import("../../cache-warning/dto.js").UiReadStore,
    runManager: import("../../resume/run-operations.js").RunManager | undefined,
    record: import("@codescan/history").ScanRecord,
  ) => import("../../cache-warning/dto.js").ApiScanDetail;
  readonly uiReadStoreFrom: (
    store: import("@codescan/history").HistoryStore,
  ) => import("../../cache-warning/dto.js").UiReadStore;
}

function splitStep0032(splitContext: SplitStep0032Context): void {
  const { store, owner, buildScanDetail, uiReadStoreFrom } = splitContext;
  splitStep0030({ store, owner, buildScanDetail, uiReadStoreFrom });
}

function splitStep0033(): void {
  splitStep0031();
}

interface SplitStep0034Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly owner: string;
  readonly buildScanDetail: (
    store: import("../../cache-warning/dto.js").UiReadStore,
    runManager: import("../../resume/run-operations.js").RunManager | undefined,
    record: import("@codescan/history").ScanRecord,
  ) => import("../../cache-warning/dto.js").ApiScanDetail;
  readonly uiReadStoreFrom: (
    store: import("@codescan/history").HistoryStore,
  ) => import("../../cache-warning/dto.js").UiReadStore;
}

function splitStep0034(splitContext: SplitStep0034Context): void {
  const { store, owner, buildScanDetail, uiReadStoreFrom } = splitContext;
  splitStep0032({ store, owner, buildScanDetail, uiReadStoreFrom });
}

function splitStep0035(): void {
  splitStep0033();
}

interface SplitStep0036Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly owner: string;
  readonly buildScanDetail: (
    store: import("../../cache-warning/dto.js").UiReadStore,
    runManager: import("../../resume/run-operations.js").RunManager | undefined,
    record: import("@codescan/history").ScanRecord,
  ) => import("../../cache-warning/dto.js").ApiScanDetail;
  readonly uiReadStoreFrom: (
    store: import("@codescan/history").HistoryStore,
  ) => import("../../cache-warning/dto.js").UiReadStore;
}

function splitStep0036(splitContext: SplitStep0036Context): void {
  const { store, owner, buildScanDetail, uiReadStoreFrom } = splitContext;
  splitStep0034({ store, owner, buildScanDetail, uiReadStoreFrom });
}

export function splitStep0037(): void {
  splitStep0035();
}

interface SplitStep0038Context {
  readonly store: import("@codescan/history").HistoryStore;
  readonly owner: string;
  readonly buildScanDetail: (
    store: import("../../cache-warning/dto.js").UiReadStore,
    runManager: import("../../resume/run-operations.js").RunManager | undefined,
    record: import("@codescan/history").ScanRecord,
  ) => import("../../cache-warning/dto.js").ApiScanDetail;
  readonly uiReadStoreFrom: (
    store: import("@codescan/history").HistoryStore,
  ) => import("../../cache-warning/dto.js").UiReadStore;
}

function splitStep0038(splitContext: SplitStep0038Context): void {
  const { store, owner, buildScanDetail, uiReadStoreFrom } = splitContext;
  splitStep0036({ store, owner, buildScanDetail, uiReadStoreFrom });
}

type SplitArray0001Type = number[];

export function splitArray0001(
  store: import("@codescan/history").HistoryStore,
): SplitArray0001Type {
  return [
    store.openStreamRun("scan-1", "corpcheck:garbage", "fp", "ifp", {
      startedAt: 1600,
    }),
    store.openStreamRun("scan-1", "oss:", "fp", "ifp", {
      startedAt: 1700,
    }),
    store.openStreamRun("scan-1", "oss:fio+fio", "fp", "ifp", {
      startedAt: 1800,
    }),
    store.openStreamRun("scan-1", "oss:fio+gitleaks", "fp", "ifp", {
      startedAt: 1900,
    }),
  ];
}

type SplitObject0002Type = Pick<
  import("@codescan/history").OpenScanInput,
  "reveal" | "total" | "startedAt" | "request"
>;

function splitObject0002(): SplitObject0002Type {
  return {
    reveal: false,
    total: 3,
    startedAt: 1000,
    request: {
      v: 1,
      streams: ["agw"],
      maxFileBytes: 1024,
      inputHashes: {
        internalDomains: "h1",
        roster: "h2",
        customSpecs: "h3",
      },
      detectors: ["agw@1"],
    },
  };
}

type SplitObject0001Type = Pick<
  import("@codescan/history").OpenScanInput,
  "id" | "targetDir" | "streams" | "configHash" | "reveal" | "total" | "startedAt"
>;

export function splitObject0001(): SplitObject0001Type {
  return {
    id: "scan-1",
    targetDir: "/repo",
    streams: ["agw"],
    configHash: "cfg",
    reveal: false,
    total: 0,
    startedAt: 1000,
  };
}

type SplitObject0003Type = Pick<
  import("@codescan/history").OpenScanInput,
  "id" | "targetDir" | "streams" | "configHash" | "reveal" | "total" | "startedAt"
>;

function splitObject0003(): SplitObject0003Type {
  return {
    id: "scan-1",
    targetDir: "/repo",
    streams: ["agw"],
    configHash: "cfg",
    reveal: false,
    total: 3,
    startedAt: 1000,
  };
}

export function splitStep0039(
  store: import("@codescan/history").HistoryStore,
  buildScanDetail: (
    store: import("../../cache-warning/dto.js").UiReadStore,
    runManager: import("../../resume/run-operations.js").RunManager | undefined,
    record: import("@codescan/history").ScanRecord,
  ) => import("../../cache-warning/dto.js").ApiScanDetail,
  uiReadStoreFrom: (
    store: import("@codescan/history").HistoryStore,
  ) => import("../../cache-warning/dto.js").UiReadStore,
): void {
  try {
    const owner = store.acquireRun("scan-1", "foreign-owner", 45_000);
    if (owner === undefined) throw new Error("expected the run lease");
    store.openScan(
      {
        id: "scan-1",
        targetDir: "/repo",
        streams: ["agw"],
        configHash: "cfg",
        ...splitObject0002(),
      },
      owner,
    );
    splitStep0038({ store, owner, buildScanDetail, uiReadStoreFrom });
  } finally {
    store.close();
  }
}

export function splitStep0040(): void {
  it("keeps activeJob null for an interrupted running scan", async () => {
    const { openHistory } = await import("@codescan/history");
    const { buildScanDetail, uiReadStoreFrom } = await import("../read.js");
    const store = openHistory(":memory:");
    try {
      store.openScan({
        ...splitObject0003(),
      });
      splitStep0004(store, buildScanDetail, uiReadStoreFrom);
    } finally {
      store.close();
    }
  });
}
