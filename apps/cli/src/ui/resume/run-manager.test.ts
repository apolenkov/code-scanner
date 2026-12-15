import { rm } from "node:fs/promises";

import { openHistory } from "@codescan/history";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  cleanupRuns,
  REAL_SCAN_TIMEOUT_MS,
  resources,
} from "../../test-utils/ui-api/ui-run-manager.fixture.js";
import { createUiDriftProbe } from "./run-manager.js";
import { openedScan } from "./run-manager-test/helper-1.fixture.js";
import {
  splitStep0010,
  splitStep0016,
  splitStep0020,
  splitStep0022,
  splitStep0028,
  splitStep0034,
} from "./run-manager-test/helper-2.fixture.js";
import { splitStep0037 } from "./run-manager-test/helper-3.fixture.js";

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

  it("rejects an export destination that is relative, the target, inside it, or its ancestor", async () => {
    await splitStep0022();
  });

  it("reports a foreign stream-run over a terminal scan", () => {
    splitStep0020();
  });

  it("polls a foreign stream-run and emits its terminal event", async () => {
    vi.useFakeTimers({ now: 10_000 });
    const store = openHistory(":memory:", { now: () => Date.now() });
    store.openScan(openedScan("scan-sse"));
    await splitStep0010(store);
  });

  it(
    "starts a background scan, writes safe metadata, and finishes history",
    async () => {
      await splitStep0016();
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  splitStep0028();
});

describe("dashboard drift probe", () => {
  afterEach(async () => {
    resources.stores.splice(0).forEach((store) => {
      store.close();
    });
    await Promise.all(
      resources.roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
    );
  });

  it("compares live tracked paths against the original scan manifest", async () => {
    await splitStep0034();
  });

  it("fails closed when a legacy scan has no tracked-file manifest", async () => {
    const store = openHistory(":memory:");
    store.openScan(openedScan("legacy"));
    const scan = store.getScan("legacy");
    if (scan === undefined) throw new Error("expected the scan record");

    await expect(createUiDriftProbe(store)(scan)).rejects.toMatchObject({
      code: "invalid-request",
      details: { reason: "original-file-set-unavailable" },
    });
    store.close();
  });

  splitStep0037();
});
