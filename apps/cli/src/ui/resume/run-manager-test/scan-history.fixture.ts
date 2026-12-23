import type { HistoryStore } from "@codescan/history";

import { CLOCK, LEASE_MS } from "../../../test-utils/async-fixture/test-values.fixture.js";
import {
  builder,
  env,
  preflightDeps,
  resources,
} from "../../../test-utils/ui-api/ui-run-manager.fixture.js";
import type { MutableArray } from "../../lifecycle/mutable-collections.js";
import type { UiRunManagerOptions } from "../run-operations.js";

export const openLegacyJudgedScan = (store: HistoryStore, targetDir: string, id: string): void => {
  store.openScan({
    id,
    targetDir,
    streams: ["agw"],
    configHash: "legacy-config",
    reveal: false,
    total: 0,
    startedAt: 1000,
    request: {
      v: 1,
      streams: ["agw"],
      judge: "jev",
      maxFileBytes: 1024,
      inputHashes: {
        internalDomains: "domains",
        roster: "roster",
        customSpecs: "specs",
      },
      detectors: ["jev@jev-latest+adapter-contract-1", "agw@1.0.0"],
    },
  });
  store.finishScan(id, "completed", { counts: { files: 0 } }, CLOCK.finished);
};

export interface OpenedScanFixture {
  readonly id: string;
  readonly targetDir: string;
  readonly streams: readonly ["agw"];
  readonly configHash: string;
  readonly reveal: boolean;
  readonly total: number;
  readonly startedAt: number;
}

export const openedScan = (id: string): OpenedScanFixture => ({
  id,
  targetDir: "/repo",
  streams: ["agw"],
  configHash: "config-fp",
  reveal: false,
  total: 10,
  startedAt: 1000,
});

export const baseManagerOptions = (
  store: HistoryStore,
  historyPath: string,
): UiRunManagerOptions => ({
  store,
  historyPath,
  env: env(),
  preflightDeps,
  buildDetectors: builder(),
});

export const recordingDetectorBuilder =
  (receivedText: MutableArray<string>): NonNullable<UiRunManagerOptions["buildDetectors"]> =>
  (input) => ({
    detectors: input.streams.map((id) => ({
      id,
      version: `${id}@test-v1`,
      scan: ({ item }) => {
        receivedText.push(item.text);
        return Promise.resolve({ status: "ok", findings: [] });
      },
    })),
    close: () => Promise.resolve(),
  });

export interface ForeignStreamRunOptions {
  readonly scanId: string;
  readonly stream: string;
  readonly version: string;
  readonly startedAt?: number;
}

export interface ForeignStreamRun {
  readonly owner: string;
  readonly runId: number;
}

export const openForeignStreamRun = (
  store: HistoryStore,
  { scanId, stream, version, startedAt }: ForeignStreamRunOptions,
): ForeignStreamRun => {
  const owner = store.acquireRun(scanId, "foreign-owner", LEASE_MS);
  if (owner === undefined) throw new Error("expected the run lease");
  const runId = store.openStreamRun(scanId, stream, version, "stream-fp", {
    owner,
    ...(startedAt === undefined ? {} : { startedAt }),
    doneAtStart: 4,
  });
  return { owner, runId };
};

export const disposeTestStore = (store: HistoryStore): void => {
  store.close();
  resources.stores.splice(resources.stores.indexOf(store), 1);
};
