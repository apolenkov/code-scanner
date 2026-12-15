import { afterEach, describe, it, vi } from "vitest";

import { cleanupFixtures } from "../../test-utils/ui-api/ui-export.fixture.js";
import { splitStep0008, splitStep0017 } from "./export-test/helper-1.fixture.js";
import {
  splitArray0001,
  splitStep0009,
  splitStep0011,
  splitStep0012,
  splitStep0016,
  splitStep0021,
} from "./export-test/helper-2.fixture.js";

vi.mock("@codescan/report", async (importOriginal) =>
  (await import("../../test-utils/ui-api/ui-export-mocks.fixture.js")).reportMock(importOriginal),
);

vi.mock("../../viewer-template.js", async () =>
  (await import("../../test-utils/ui-api/ui-export-mocks.fixture.js")).viewerTemplateMock(),
);

afterEach(cleanupFixtures);

describe("exportReport", () => {
  it("preserves model invocation attempts separately from checked groups", async () => {
    await splitStep0009();
  });

  it("rebuilds Pi coverage, provenance, timings and per-file Pi evidence", async () => {
    await splitStep0011();
  });

  it("rejects a Pi-enabled scan with missing Pi evidence safely", async () => {
    await splitStep0008();
  });

  it("rejects Pi coverage that disagrees with persisted per-file statuses", async () => {
    await splitStep0017();
  });

  it("keeps read-phase exclusions out of the exported Pi counters", async () => {
    await splitStep0012();
  });

  it.each([...splitArray0001()])(
    "rejects a scan recorded before the fix with %s",
    async (_case, seed) => {
      await splitStep0016(seed);
    },
  );

  splitStep0021();
});
