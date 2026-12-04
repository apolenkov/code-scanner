import { describe, expect, it } from "vitest";

import type { PiReviewProvenance } from "../domain/finding.js";
import { canReusePiResult } from "./pi-result-reuse.js";

const provenance = (
  overrides: Partial<PiReviewProvenance> = {},
): PiReviewProvenance => ({
  providerId: "pi-provider",
  modelId: "pi-model",
  modelRevision: "rev-abc123",
  routeFingerprint: "route-abc123",
  detectorVersion: "pi@1.0.0",
  contractVersion: "pi-review-v1",
  ...overrides,
});

describe("canReusePiResult", () => {
  it("reuses results with pinned model and route identities", () => {
    expect(canReusePiResult(provenance())).toBe(true);
  });

  it.each([["unknown"], ["latest"], [""]])(
    "never reuses the mutable alias %s",
    (alias) => {
      expect(canReusePiResult(provenance({ modelRevision: alias }))).toBe(
        false,
      );
      expect(canReusePiResult(provenance({ routeFingerprint: alias }))).toBe(
        false,
      );
    },
  );

  it("rejects non-string identities instead of coercing them", () => {
    for (const value of [undefined, null]) {
      expect(
        canReusePiResult(
          provenance({ modelRevision: value as unknown as string }),
        ),
      ).toBe(false);
    }
  });

  it("requires both pins and a provenance", () => {
    expect(canReusePiResult(undefined)).toBe(false);
    expect(canReusePiResult(provenance({ routeFingerprint: "unknown" }))).toBe(
      false,
    );
  });
});
