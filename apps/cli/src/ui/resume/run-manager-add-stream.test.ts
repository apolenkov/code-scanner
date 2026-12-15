import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, it, vi } from "vitest";

import {
  cleanupRuns,
  createRepo,
  GIT_COMMAND,
  REAL_SCAN_TIMEOUT_MS,
} from "../../test-utils/ui-api/ui-run-manager.fixture.js";
import { createMutableArray } from "../lifecycle/mutable-collections.js";
import { caseSetup0001, caseStep0002 } from "./run-manager-add-stream-test/helper-1.fixture.js";
import { splitStep0026, splitStep0029 } from "./run-manager-add-stream-test/helper-2.fixture.js";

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

  it(
    "runs Pi on the saved files when it is added to an OSS-only scan",
    async () => {
      const { historyPath, repo, store } = await createRepo();
      const calls = createMutableArray<string>();
      const manager = caseSetup0001(store, historyPath, calls);
      const { id } = await manager.start({ targetDir: repo, streams: ["oss"] });
      await caseStep0002({ store, id, manager, calls });
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it(
    "recomputes path-dependent OSS when a resumed file joins another SHA group",
    async () => {
      const { root, historyPath, repo, store } = await createRepo(["a.ts", "b.ts"]);
      const firstContent = "const shared = true;\n";
      await writeFile(join(repo, "a.ts"), firstContent);
      await writeFile(join(repo, "b.ts"), "const separate = true;\n");
      execFileSync(GIT_COMMAND, ["add", "a.ts", "b.ts"], { cwd: repo });
      await splitStep0026({ repo, root, store, historyPath, firstContent });
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  splitStep0029();
});
