import { describe, expect, it } from "vitest";

import type { ScanRequestSnapshot } from "./history-types.js";
import { decodeScanRequest } from "./request-decode.js";
import { requestJsonOf } from "./scan-request-json.js";

const inputHashes = {
  internalDomains: "h-domains",
  roster: "h-roster",
  customSpecs: "h-specs",
};

const fullRequest = (): ScanRequestSnapshot => ({
  v: 1,
  streams: ["oss", "pi"],
  ossTools: ["gitleaks"],
  judge: "off",
  deadlineAt: "2026-10-03T00:00:00.000Z",
  piMaxFiles: 5,
  piMode: "triage",
  piTriageThreshold: 0.3,
  piReviewProvenance: {
    providerId: "gateway",
    modelId: "model-a",
    modelRevision: "release-42",
    routeFingerprint: "route-42",
    detectorVersion: "pi@1",
    contractVersion: "pi-review-v1",
  },
  maxFileBytes: 1_048_576,
  inputHashes,
  detectors: ["oss@1", "pi@1"],
});

describe("requestJsonOf", () => {
  it("round-trips a full snapshot through decodeScanRequest", () => {
    const request = fullRequest();
    expect(
      decodeScanRequest(JSON.parse(requestJsonOf(request)), "test"),
    ).toEqual(request);
  });

  it("round-trips a minimal snapshot with every optional absent", () => {
    const request: ScanRequestSnapshot = {
      v: 1,
      streams: ["oss"],
      maxFileBytes: 1024,
      inputHashes,
      detectors: ["oss@1"],
    };
    expect(
      decodeScanRequest(JSON.parse(requestJsonOf(request)), "test"),
    ).toEqual(request);
  });
});
