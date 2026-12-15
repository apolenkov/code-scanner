import { afterEach, describe, it, vi } from "vitest";

import {
  cleanupRuns,
  createRepo,
  deferred,
  manifestHarness,
  REAL_SCAN_TIMEOUT_MS,
} from "../../test-utils/ui-api/ui-run-manager.fixture.js";
import { caseSetup0001, caseStep0003 } from "./run-manager-shutdown-test/helper-1.fixture.js";
import {
  caseSetup0002,
  splitStep0029,
  splitStep0032,
  splitStep0033,
} from "./run-manager-shutdown-test/helper-3.fixture.js";

vi.mock("../../viewer-template.js", async () =>
  (await import("../../test-utils/ui-api/ui-run-manager-mocks.fixture.js")).viewerTemplateMock(),
);

vi.mock("../streams/streams.js", async (importOriginal) =>
  (await import("../../test-utils/ui-api/ui-run-manager-mocks.fixture.js")).streamsMock(
    importOriginal,
  ),
);

describe("createUiRunManager foreign active-job progress", () => {
  afterEach(cleanupRuns);

  it("stops an active detector and waits for its group to drain", async () => {
    const { historyPath, repo, store } = await createRepo();
    const manifest = manifestHarness();
    const started = deferred();
    const scan = caseSetup0001(started);
    const manager = caseSetup0002({ store, historyPath, scan, manifest });
    const { id } = await manager.start({ targetDir: repo, streams: ["agw"] });
    await caseStep0003({ started, manager, id, store });
  });

  it(
    "emits done when registered resume preparation fails",
    async () => {
      await splitStep0033();
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it(
    "shutdown prevents the next finish-skipped job after successful cleanup",
    async () => {
      await splitStep0029();
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  splitStep0032();
});
