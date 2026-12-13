import { rmSync } from "node:fs";

import type { ScanRequestSnapshot } from "@codescan/history";
import { openHistory } from "@codescan/history";

import { buildScanDetail, uiReadStoreFrom } from "../ui/read.js";

export const stores: ReturnType<typeof openHistory>[] = [];

export const roots: string[] = [];

export const openStore = (): ReturnType<typeof openHistory> => {
  const store = openHistory(":memory:");
  stores.push(store);
  return store;
};

export const cleanupFixtures = () => {
  for (const store of stores.splice(0)) store.close();
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
};

export const requestSnapshot = (
  over: Partial<ScanRequestSnapshot> = {},
): ScanRequestSnapshot => ({
  v: 1,
  streams: ["agw"],
  judge: "off",
  maxFileBytes: 1024,
  inputHashes: {
    internalDomains: "domains",
    roster: "roster",
    customSpecs: "specs",
  },
  detectors: ["agw@1.0.0"],
  ...over,
});

export const openScanWith = (
  store: ReturnType<typeof openHistory>,
  over: { readonly request?: ScanRequestSnapshot } = {},
): void => {
  store.openScan({
    id: "scan-1",
    targetDir: "/repo",
    streams: ["agw"],
    configHash: "cfg",
    reveal: false,
    total: 0,
    startedAt: 1000,
    ...over,
  });
};

export const detailOf = (
  store: ReturnType<typeof openHistory>,
  scanId: string,
) => {
  const record = store.getScan(scanId);
  if (record === undefined) throw new Error("expected scan row");
  return buildScanDetail(uiReadStoreFrom(store), undefined, record);
};
