import type { Finding } from "@codescan/core";
import type { HistoryStore } from "@codescan/history";
import { openHistory } from "@codescan/history";

import { createMutableArray } from "../../ui/lifecycle/mutable-collections.js";

const stores = createMutableArray<HistoryStore>();

export const openStore = (): HistoryStore => {
  const store = openHistory(":memory:");
  stores.push(store);
  return store;
};

export const cleanupFixtures = (): void => {
  stores.splice(0).forEach((store) => {
    {
      store.close();
    }
  });
};

export const finding = (over: Partial<Finding> = {}): Finding => ({
  id: "0123456789abcdef",
  paths: ["src/hr/payroll.ts"],
  kind: "person-name",
  detectors: ["agw"],
  severity: "high",
  span: { startLine: 12, endLine: 12 },
  excerpt: "Ив**ов А.",
  confidence: "high",
  detectorVersion: "agw@1.0.0",
  ...over,
});
