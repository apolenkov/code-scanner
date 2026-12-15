import { afterEach, describe, it, vi } from "vitest";

import { cleanupRuns } from "../../test-utils/ui-api/ui-run-manager.fixture.js";
import {
  splitStep0017,
  splitStep0020,
  splitStep0021,
  splitStep0023,
  splitStep0028,
  splitStep0029,
} from "./run-manager-resume-test/helper-3.fixture.js";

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

  it("requires drift confirmation and restricts add-stream to saved paths", async () => {
    await splitStep0017();
  });

  it("allows add-stream after a stopped scan and keeps the original path set", async () => {
    await splitStep0020();
  });

  it("resumes an interrupted run and reruns only unfinished groups", async () => {
    await splitStep0021();
  });

  it("recomputes a resumed Pi-snapshot scan whose fingerprint changed, in the same scan", async () => {
    await splitStep0023();
  });

  it("refuses resume and add-stream of a pre-default scan whose only drift is the pi +batch suffix", async () => {
    await splitStep0029();
  });

  splitStep0028();
});
