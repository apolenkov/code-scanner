import type { HistoryStore, ScanRequestSnapshot } from "@codescan/history";

import { requestSnapshot } from "../../../test-utils/ui-api/ui-read.fixture.js";

export const openMalformedStreamRuns = (store: HistoryStore): readonly number[] => [
  store.openStreamRun("scan-1", "bad key!", "fp", "ifp", { startedAt: 1500 }),
  store.openStreamRun("scan-1", "corpcheck:garbage", "fp", "ifp", { startedAt: 1600 }),
  // Noncanonical oss keys streamKeyOf never emits: empty segment,
  // duplicated tool (canonical 'oss:fio'), full set (canonical 'oss').
  store.openStreamRun("scan-1", "oss:", "fp", "ifp", { startedAt: 1700 }),
  store.openStreamRun("scan-1", "oss:fio+fio", "fp", "ifp", { startedAt: 1800 }),
  store.openStreamRun("scan-1", "oss:fio+gitleaks", "fp", "ifp", { startedAt: 1900 }),
];

export const malformedRequestSnapshot = (): ScanRequestSnapshot => ({
  ...requestSnapshot({ detectors: ["agw@1.0.0", "corpcheck@1.0.0"] }),
  streams: ["agw", "corpcheck", "bad id", "oss:fio", ""],
});
