import { rmSync } from "node:fs";

import { afterEach, describe, it, vi } from "vitest";

import { forEachSequential } from "../../test-utils/async-fixture/async-fixture.js";
import {
  expectRemovedFeatureRejected,
  exportAuthorizedReport,
  legacyScanCases,
  removedFeatureRoutes,
  seedLegacyScan,
  startAuthorizedScan,
  verifyAuthGate,
  verifyMaskedFinding,
  verifyScanHistoryAndDetail,
  waitForCompletedScan,
} from "./lifecycle-test/scan-lifecycle-scenarios.fixture.js";
import {
  handles,
  openTestStore,
  prepareLifecycleWorkspace,
  roots,
  SCAN_TIMEOUT_MS,
  startUiService,
  stores,
} from "./lifecycle-test/ui-service-harness.fixture.js";

vi.mock("../../viewer-template.js", () => ({
  loadHtmlTemplate: () => Promise.resolve("<html><body>__REPORT_JSON__</body></html>"),
}));

afterEach(async () => {
  await forEachSequential(handles.splice(0), async (handle) => {
    await handle.close();
  });
  stores.splice(0).forEach((store) => {
    store.close();
  });
  roots.splice(0).forEach((root) => {
    rmSync(root, { recursive: true, force: true });
  });
});

describe("authorized POST /api/scans — full lifecycle", () => {
  it("rejects a wrong token before any handler side effects", async () => {
    const { root, repo, dbPath } = prepareLifecycleWorkspace();
    const store = openTestStore(dbPath);
    const port = await startUiService({ store, dbPath, root });
    await verifyAuthGate(port, repo);
  });

  it(
    "runs the real service path to history and exports the report",
    async () => {
      const { root, repo, dbPath } = prepareLifecycleWorkspace();
      const store = openTestStore(dbPath);
      const port = await startUiService({ store, dbPath, root });
      await verifyAuthGate(port, repo);
      const id = await startAuthorizedScan(port, repo);
      await waitForCompletedScan(store, id, repo);
      await verifyScanHistoryAndDetail(store, port, id);
      await verifyMaskedFinding(port, id);
      await exportAuthorizedReport(port, id, root);
    },
    SCAN_TIMEOUT_MS + 30_000,
  );
});

describe("resume and add-stream of scans from removed features", () => {
  const routeCases = legacyScanCases.flatMap((scan) =>
    removedFeatureRoutes.map((route) => ({ ...scan, ...route })),
  );

  it.each(routeCases)(
    "$route answers 422 $code for a saved $name scan, not the generic preflight error",
    async ({ streams, piMode, code, path, body: requestBody }) => {
      const { root, repo, dbPath } = prepareLifecycleWorkspace();
      const store = openTestStore(dbPath);
      seedLegacyScan(store, repo, { streams, piMode });
      store.finishScan("old-scan", "completed", { counts: { files: 0 } }, 2000);
      const port = await startUiService({ store, dbPath, root });

      await expectRemovedFeatureRejected({ port, path, repo, requestBody, code, store });
    },
  );
});
