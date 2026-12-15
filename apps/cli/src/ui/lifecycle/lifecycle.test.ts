import { rmSync } from "node:fs";
import { join } from "node:path";

import { openHistory } from "@codescan/history";
import { afterEach, describe, it, vi } from "vitest";

import { forEachSequential } from "../../test-utils/async-fixture/async-fixture.js";
import { uiReadStoreFrom } from "../read/read.js";
import { createUiRunManager } from "../resume/run-manager.js";
import { createUiServer } from "../scan-deps/server.js";
import {
  handles,
  makeRoot,
  roots,
  SCAN_TIMEOUT_MS,
  staticDir,
  stores,
  TOKEN,
} from "./lifecycle-test/helper-1.fixture.js";
import {
  makeRepo,
  splitArray0001,
  splitArray0002,
  splitObject0001,
  splitStep0011,
  splitStep0024,
} from "./lifecycle-test/helper-2.fixture.js";

vi.mock("../../viewer-template.js", () => ({
  loadHtmlTemplate: () => Promise.resolve("<html><body>__REPORT_JSON__</body></html>"),
}));

afterEach(async () => {
  await forEachSequential(handles.splice(0), async (handle) => {
    await handle.close();
  });
  stores.splice(0).forEach((store) => {
    {
      store.close();
    }
  });
  roots.splice(0).forEach((root) => {
    {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("authorized POST /api/scans — full lifecycle", () => {
  it(
    "runs the real service path to history and exports the report",
    async () => {
      const root = makeRoot();
      const repo = makeRepo(root);
      const dbPath = join(root, "history.db");
      const store = openHistory(dbPath);
      stores.push(store);
      // Same wiring as `code-scanner ui` in main.ts: one history path
      // shared by the read store and the central-run writer.
      const manager = createUiRunManager({
        store,
        historyPath: dbPath,
        env: { PATH: process.env.PATH ?? "" },
      });
      const handle = await createUiServer({
        store: uiReadStoreFrom(store),
        runManager: manager,
        staticDir: await staticDir(root),
        token: TOKEN,
        port: 0,
      });
      await splitStep0011({ handle, repo, store, root });
    },
    SCAN_TIMEOUT_MS + 30_000,
  );
});

describe("resume and add-stream of scans from removed features", () => {
  const legacyScans = [...splitArray0001()];

  const routes = [...splitArray0002()];

  it.each(legacyScans.flatMap((scan) => routes.map((route) => ({ ...scan, ...route }))))(
    "$route answers 422 $code for a saved $name scan, not the generic preflight error",
    async ({ streams, piMode, code, path, body: requestBody }) => {
      const root = makeRoot();
      const repo = makeRepo(root);
      const dbPath = join(root, "history.db");
      const store = openHistory(dbPath);
      stores.push(store);
      store.openScan({
        id: "old-scan",
        targetDir: repo,
        streams,
        configHash: "legacy-config",
        reveal: false,
        ...splitObject0001(streams, piMode),
      });
      await splitStep0024({ store, dbPath, root, path, requestBody, repo, code });
    },
  );
});
