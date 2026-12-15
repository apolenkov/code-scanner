import { describe, expect, it } from "vitest";

import { centralScanInput } from "../preflight/request-fingerprint.js";

const fingerprint = {
  configHash: "hash",
  detectors: ["oss@1"],
  request: { streams: ["oss"], detectors: ["oss@1"] },
} as unknown as Parameters<typeof centralScanInput>[0]["fingerprint"];

const base = {
  targetDir: "/repo",
  headSha: "abc",
  config: { streams: ["oss"], reveal: false },
  fingerprint,
  startedAt: 5,
} as const;

describe("centralScanInput", () => {
  caseStep0001();
  caseStep0002();
});

function caseStep0001(): void {
  it("builds one record for CLI and UI when no deadline is set", () => {
    expect(centralScanInput(base)).toEqual({
      targetDir: "/repo",
      headSha: "abc",
      streams: ["oss"],
      configHash: "hash",
      reveal: false,
      total: 0,
      startedAt: 5,
      request: fingerprint.request,
    });
  });
}

function caseStep0002(): void {
  it("omits headSha when unknown and adds the UI deadline to the request", () => {
    const record = centralScanInput({
      ...base,
      headSha: undefined,
      deadlineAt: "2026-01-01T00:00:00Z",
    });
    expect("headSha" in record).toBe(false);
    expect(record.request).toEqual({
      ...fingerprint.request,
      deadlineAt: "2026-01-01T00:00:00Z",
    });
  });
}
