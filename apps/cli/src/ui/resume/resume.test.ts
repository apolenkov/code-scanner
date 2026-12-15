import type { StoredDetectorResult } from "@codescan/core";
import { OSS_DETECTOR_VERSION } from "@codescan/detectors";
import { describe, expect, it, vi } from "vitest";

import { storedResultsForScan } from "./resume.js";
import {
  caseConst0002,
  caseSetup0003,
  fingerprint,
  scan,
  splitStep0006,
  splitStep0014,
  storeOf,
} from "./resume-test/helper-1.fixture.js";
import { caseStep0004, splitStep0022 } from "./resume-test/helper-2.fixture.js";

describe("dashboard resume fingerprints", () => {
  it("rejects resume keys from the previous OSS adapter version", () => {
    const readKeys = vi.fn(() => new Map());
    const current = fingerprint({
      detectors: [`${OSS_DETECTOR_VERSION}+gl:current`, "agw@1.0.0"],
    });

    expect(() => storedResultsForScan(scan(), current, storeOf(readKeys))).toThrow(
      expect.objectContaining({ details: { reason: "detectors" } }),
    );
    expect(readKeys).not.toHaveBeenCalled();
  });

  it("rejects resuming a historical Jev-judged scan", () => {
    splitStep0014();
  });

  it("rejects reveal, legacy, config, and detector mismatches before reading keys", () => {
    splitStep0006();
  });

  it("recomputes within the same scan when a Pi-snapshot request's fingerprint changed", () => {
    const piRequest = caseConst0002;
    const piScan = scan({ request: piRequest });
    const changed = caseSetup0003(piRequest);
    const read = vi.fn((): Map<string, StoredDetectorResult> => new Map());
    const store = storeOf(read);
    caseStep0004({ piScan, changed, piRequest, store, read });
  });

  splitStep0022();
});
