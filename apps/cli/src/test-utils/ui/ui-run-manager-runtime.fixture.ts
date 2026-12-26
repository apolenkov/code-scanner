// Mock only the manager unit-test runtime. Import the entry points through
// this fixture so their dependencies cannot load before Vitest registers the mocks.
import { vi } from "vitest";

import {
  createUiDriftProbe,
  createUiRunManager,
  type UiRunManager,
} from "../../ui/run-manager/run-manager.js";

vi.mock("../../viewer-template.js", async () =>
  (await import("./ui-run-manager-mocks.fixture.js")).viewerTemplateMock(),
);

vi.mock("../../ui/scan-input/streams.js", async (importOriginal) =>
  (await import("./ui-run-manager-mocks.fixture.js")).streamsMock(importOriginal),
);

export { createUiDriftProbe, createUiRunManager, type UiRunManager };
