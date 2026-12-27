import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openHistory } from "@codescan/history";
import { afterEach, expect, it, vi } from "vitest";

import { scanInput } from "../../test-utils/ui/ui-fixtures.js";
import {
  cleanupFixtures,
  dirs,
  errorCode,
  fakeManager,
  postJson,
  serve,
  stores,
  storeWith,
} from "../../test-utils/ui/ui-server.fixture.js";
import { exportManagerReport } from "../export/export.js";
import { ReportExportError } from "../export/export-db.js";
import { uiReadStoreFrom } from "../read/read.js";

afterEach(cleanupFixtures);

const expectedErrors: readonly (readonly [ReportExportError["code"], number])[] = [
  ["export-destination-exists", 409],
  ["export-metadata-invalid", 422],
  ["scan-not-found", 404],
];

it.each(expectedErrors)("returns the expected HTTP error for %s", async (code, status) => {
  const manager = fakeManager({
    exportReport: vi.fn(() =>
      Promise.reject(new ReportExportError(code, "synthetic export error")),
    ),
  });
  const store = uiReadStoreFrom(storeWith((history) => history.openScan(scanInput())));
  const { port } = await serve({ store, runManager: manager });
  const response = await postJson(port, "/api/scans/scan-1/report", { outDir: "/reports/out" });
  expect(response.status).toBe(status);
  expect(errorCode(response)).toBe(code);
});

const exportFixture = async () => {
  const root = await mkdtemp(join(tmpdir(), "codescan-http-export-"));
  dirs.push(root);
  const targetDir = join(root, "repo");
  await mkdir(targetDir);
  const historyPath = join(root, "history.db");
  const history = openHistory(historyPath);
  stores.push(history);
  history.openScan(scanInput({ targetDir }));
  const manager = fakeManager({
    exportReport: (scanId, outDir) =>
      exportManagerReport({ store: history, historyPath, scanId, outDir }),
  });
  const { port } = await serve({ store: uiReadStoreFrom(history), runManager: manager });
  return { port, outDir: join(root, "out") };
};

it("reports an occupied destination through the real exporter and HTTP route", async () => {
  const { port, outDir } = await exportFixture();
  await mkdir(outDir);
  const response = await postJson(port, "/api/scans/scan-1/report", { outDir });
  expect(response.status).toBe(409);
  expect(errorCode(response)).toBe("export-destination-exists");
});

it("reports incomplete running-scan metadata through the real exporter and HTTP route", async () => {
  const { port, outDir } = await exportFixture();
  const response = await postJson(port, "/api/scans/scan-1/report", { outDir });
  expect(response.status).toBe(422);
  expect(errorCode(response)).toBe("export-metadata-invalid");
});

it("keeps unexpected export failures generic", async () => {
  const manager = fakeManager({
    exportReport: vi.fn(() => Promise.reject(new Error("synthetic detail"))),
  });
  const store = uiReadStoreFrom(storeWith((history) => history.openScan(scanInput())));
  const { port } = await serve({ store, runManager: manager });
  const response = await postJson(port, "/api/scans/scan-1/report", { outDir: "/reports/out" });
  expect(response.status).toBe(500);
  expect(errorCode(response)).toBe("internal");
  expect(response.body).not.toContain("synthetic detail");
});
