// Import the command and its history consumers through this fixture so the five mocks
// are registered before any of those modules load. Vitest isolates each test file.
import { openHistory } from "@codescan/history";
import { vi } from "vitest";

import { main } from "../../main.js";
import { readFullScanMark, writeFullScanMark } from "../../pi/full-scan-mark.js";
import { runScanCommand } from "../../scan-command/scan-command.js";

vi.mock("@codescan/history", async (importOriginal) =>
  (await import("./scan-command-mocks.fixture.js")).historyMock(importOriginal),
);
vi.mock("@codescan/detectors", async (importOriginal) =>
  (await import("./scan-command-mocks.fixture.js")).detectorsMock(importOriginal),
);
vi.mock("../../preflight/preflight.js", async (importOriginal) =>
  (await import("./scan-command-mocks.fixture.js")).preflightMock(importOriginal),
);
vi.mock("../../run-report/report-paths.js", async (importOriginal) =>
  (await import("./scan-command-mocks.fixture.js")).reportPathsMock(importOriginal),
);
vi.mock("../../viewer-template.js", async () =>
  (await import("./scan-command-mocks.fixture.js")).viewerTemplateMock(),
);

export { main, openHistory, readFullScanMark, runScanCommand, writeFullScanMark };
