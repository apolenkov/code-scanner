// Load the scan command through this module so Vitest registers the baseline mocks
// before command dependencies are imported. Each test file has its own module state.
import { vi } from "vitest";

import { runScanCommand } from "../../scan-command/scan-command.js";

vi.mock("@codescan/history", async (importOriginal) =>
  (await import("./scan-baseline-mocks.fixture.js")).historyMock(importOriginal),
);
vi.mock("@codescan/detectors", async (importOriginal) =>
  (await import("./scan-baseline-mocks.fixture.js")).detectorsMock(importOriginal),
);
vi.mock("../../preflight/preflight.js", async () =>
  (await import("./scan-baseline-mocks.fixture.js")).preflightMock(),
);
vi.mock("../../viewer-template.js", async () =>
  (await import("./scan-baseline-mocks.fixture.js")).viewerTemplateMock(),
);

export { runScanCommand };
