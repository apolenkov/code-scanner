import { describe, expect, it } from "vitest";

import type { Finding } from "../../domain/finding/finding.js";
import type { Detector } from "../ports/detector.port.js";
import type { DetectorOutcome } from "../scan-result/scan-aggregation.js";
import { abortedOutcome } from "./scan-pipeline.js";

const detector = { id: "agw" } as unknown as Detector;

const finding = { id: "f1" } as unknown as Finding;

const errorOutcome: DetectorOutcome = {
  findings: [finding],
  diagnostics: [{ code: "agw-server-error", message: "agw-server-error" }],
  usage: undefined,
  called: true,
  status: "error",
};

describe("abortedOutcome", () => {
  it("keeps findings and drops the error diagnostics", () => {
    const stream = abortedOutcome(detector, errorOutcome, 5);

    expect(stream.status).toBe("skipped");
    expect(stream.callDurationMs).toBe(5);
    expect(stream.outcome?.status).toBe("skipped");
    expect(stream.outcome?.findings).toEqual([finding]);
    expect(stream.outcome?.diagnostics).toEqual([]);
  });
  it("leaves the outcome absent when nothing was found", () => {
    const stream = abortedOutcome(detector, { ...errorOutcome, findings: [] }, undefined);

    expect(stream.status).toBe("skipped");
    expect(stream.outcome).toBeUndefined();
    expect(stream.callDurationMs).toBeUndefined();
  });
});

describe("abortedOutcome (part 2)", () => {
  it("keeps the usage of a stop when nothing was found", () => {
    const stream = abortedOutcome(
      detector,
      {
        ...errorOutcome,
        findings: [],
        usage: { input: 100, output: 20, attempts: 1 },
      },
      undefined,
    );

    expect(stream.status).toBe("skipped");
    expect(stream.outcome?.usage).toEqual({
      input: 100,
      output: 20,
      attempts: 1,
    });
    expect(stream.outcome?.diagnostics).toEqual([]);
  });
});
