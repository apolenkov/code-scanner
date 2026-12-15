import type { PiCoverageSummary } from "@codescan/core";
import { afterEach, describe, it } from "vitest";

import { historicJevFingerprint } from "../../exit-code/judge-overlay.js";
import { createStateCell, updateCell } from "../../scan-command/state-cell.js";
import { setField } from "../../test-utils/async-fixture/mutable-fixture.js";
import {
  cleanupFixtures,
  openScanWith,
  openStore,
} from "../../test-utils/ui-api/ui-read.fixture.js";
import type { UiRouteContext } from "../resume/routes.js";
import { uiReadStoreFrom } from "./read.js";
import { caseStep0012, caseStep0013, group, openFileStore } from "./read-test/helper-1.fixture.js";
import { splitStep0006, splitStep0009, splitStep0036 } from "./read-test/helper-2.fixture.js";

afterEach(cleanupFixtures);

describe("uiReadStoreFrom judge overlay", () => {
  it("serves fused judged findings to severity filters and scan counts", () => {
    const { store, dbPath } = openFileStore();
    const sha256 = "a".repeat(64);
    store.openScan({
      id: "scan-1",
      targetDir: "/repo",
      streams: ["agw", "oss"],
      configHash: "batch-config",
      reveal: false,
      total: 1,
      startedAt: 1000,
      request: {
        v: 1,
        streams: ["agw", "oss"],
        judge: "jev",
        maxFileBytes: 1024,
        inputHashes: {
          internalDomains: "domains",
          roster: "roster",
          customSpecs: "specs",
        },
        detectors: [historicJevFingerprint(), "oss@1.0.0", "agw@1.0.0"],
      },
    });
    splitStep0006(store, sha256, dbPath);
  });
});

describe("Pi evidence in scan read DTOs", () => {
  const coverage: PiCoverageSummary = {
    mode: "triage",
    threshold: 0.3,
    eligible: 2,
    selected: 1,
    checked: 1,
    notSelected: 1,
    errors: 0,
    technicalSkipped: 0,
    calls: 1,
  };

  splitStep0036(coverage);
});

describe("listScans file rows", () => {
  it("loads file rows once per scan", () => {
    const store = openStore();
    openScanWith(store);
    store.recordGroup("scan-1", group("b".repeat(64)));
    const mutable = store as unknown as {
      consolidatedFiles: typeof store.consolidatedFiles;
    };
    const inner = mutable.consolidatedFiles.bind(store);
    const fileLoads = createStateCell(0);
    setField(mutable, "consolidatedFiles", (scanId: string) => {
      updateCell(fileLoads, (currentValue) => currentValue + 1);
      return inner(scanId);
    });
    const context = {
      store: uiReadStoreFrom(store),
      contextEnabled: true,
      readJsonBody: () => Promise.resolve(undefined),
      now: () => 2000,
      homeDir: () => "/synthetic-home",
    } as UiRouteContext;
    splitStep0009(context, fileLoads);
  });
});

describe("buildScanDetail interrupted flag", () => {
  const STALE = 45_000;

  caseStep0012(STALE);

  caseStep0013(STALE);
});
