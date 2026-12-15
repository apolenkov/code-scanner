import { afterEach, describe, it } from "vitest";

import {
  cleanupFixtures,
  openScanWith,
  openStore,
  requestSnapshot,
} from "../../test-utils/ui-api/ui-read.fixture.js";
import {
  splitStep0001,
  splitStep0002,
  splitStep0007,
  splitStep0009,
  splitStep0011,
  splitStep0013,
} from "./read-scan-detail-test/helper-1.fixture.js";
import {
  splitArray0001,
  splitObject0001,
  splitStep0037,
  splitStep0039,
  splitStep0040,
} from "./read-scan-detail-test/helper-2.fixture.js";

afterEach(cleanupFixtures);

describe("buildScanDetail custom stream ids", () => {
  it("keeps a __proto__ custom stream in the coverage tally", () => {
    splitStep0007();
  });

  it("keeps a custom-only request.streams selection", () => {
    splitStep0011();
  });

  it("keeps custom ids next to builtins and drops malformed members", () => {
    splitStep0013();
  });

  it("projects a custom stream run into detectorId and addedStreams", () => {
    splitStep0009();
  });

  it("omits detectorId on stream runs with malformed streamKeys", () => {
    const store = openStore();
    openScanWith(store, { request: requestSnapshot() });
    const badIds = [
      store.openStreamRun("scan-1", "bad key!", "fp", "ifp", {
        startedAt: 1500,
      }),
      ...splitArray0001(store),
    ];
    splitStep0001(store, badIds);
  });

  splitStep0037();
});

describe("buildScanDetail activeJob", () => {
  it("passes through runManager progress with streamActivity", async () => {
    const { openHistory } = await import("@codescan/history");
    const { buildScanDetail, uiReadStoreFrom } = await import("./read.js");
    const store = openHistory(":memory:");
    try {
      store.openScan({
        ...splitObject0001(),
      });
      splitStep0002(store, buildScanDetail, uiReadStoreFrom);
    } finally {
      store.close();
    }
  });

  it("falls back to the stored snapshot for a foreign running scan", async () => {
    const { openHistory } = await import("@codescan/history");
    const { buildScanDetail, uiReadStoreFrom } = await import("./read.js");
    const store = openHistory(":memory:");
    splitStep0039(store, buildScanDetail, uiReadStoreFrom);
  });

  splitStep0040();
});
