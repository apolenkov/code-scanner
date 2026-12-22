import type { ServerResponse } from "node:http";

import type { HistoryStore } from "@codescan/history";

import type { StateCell } from "../../../scan-command/state-cell.js";
import { createStateCell, setCell } from "../../../scan-command/state-cell.js";
import { CLOCK, SHA256_LENGTH } from "../../../test-utils/async-fixture/test-values.fixture.js";
import { openScanWith, requestSnapshot } from "../../../test-utils/ui-api/ui-read.fixture.js";
import type { UiRouteContext } from "../../resume/routes.js";
import { uiReadStoreFrom } from "../read.js";
import { listScans, scanFiles } from "../read-routes.js";
import { group } from "./read-data-fixtures.fixture.js";

const SCAN_ID = "scan-1";

export interface FilesPayload {
  readonly items: readonly Record<string, unknown>[];
}

export interface ScansPayload {
  readonly scans: readonly {
    readonly counts: { readonly files: number };
    readonly coverage: Record<string, { readonly checked: number }>;
  }[];
}

interface TestResponse {
  readonly response: ServerResponse;
  readonly body: StateCell<string | undefined>;
}

const createTestResponse = (): TestResponse => {
  const body = createStateCell<string | undefined>(undefined);
  const response = {
    setHeader: () => undefined,
    writeHead: () => undefined,
    end: (bodyText?: string) => {
      setCell(body, bodyText);
    },
  } as unknown as ServerResponse;
  return { response, body };
};

const requireResponseBody = (body: StateCell<string | undefined>): string => {
  const bodyText = body.get();
  if (bodyText === undefined) throw new Error("expected JSON response");
  return bodyText;
};

export const filesRouteContext = (store: HistoryStore): UiRouteContext =>
  ({
    store: uiReadStoreFrom(store),
  }) as UiRouteContext;

export const fullRouteContext = (store: HistoryStore): UiRouteContext => ({
  store: uiReadStoreFrom(store),
  contextEnabled: true,
  readJsonBody: () => Promise.resolve(undefined),
  now: () => CLOCK.finished,
  homeDir: () => "/synthetic-home",
});

export const fetchFilesPayload = (context: UiRouteContext): FilesPayload => {
  const { response, body } = createTestResponse();
  scanFiles(
    { ctx: context, res: response, url: new URL("http://localhost/api/scans/scan-1/files") },
    SCAN_ID,
  );
  return JSON.parse(requireResponseBody(body)) as FilesPayload;
};

export const fetchScansPayload = (context: UiRouteContext): ScansPayload => {
  const { response, body } = createTestResponse();
  listScans(context, response, new URL("http://localhost/api/scans"));
  return JSON.parse(requireResponseBody(body)) as ScansPayload;
};

export const openOssCatalogueRun = (
  store: HistoryStore,
  streamKey: "oss:gitleaks" | "oss",
  status: "running" | "failed" | "stopped-manual" | "completed",
): void => {
  openScanWith(store, {
    request: requestSnapshot({ streams: ["oss"], ossTools: ["fio"] }),
  });
  store.recordGroup(SCAN_ID, group("b".repeat(SHA256_LENGTH)));
  store.finishScan(SCAN_ID, "completed", undefined, CLOCK.finished);
  const runId = store.openStreamRun(SCAN_ID, streamKey, "oss@1", "cfg", {
    startedAt: 3000,
  });
  if (status !== "running") {
    store.finishScanRun(runId, { status, finishedAt: 4000 });
  }
};
