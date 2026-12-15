import { describe, expect, it } from "vitest";

import type { RawFindingInput } from "../fusion.service.js";
import { normalizeFinding } from "../fusion.service.js";

const RAW: RawFindingInput = {
  kind: "credential-secret",
  excerpt: "super-secret-token-value",
  span: { startLine: 7, endLine: 7 },
  confidence: "high",
  detectorVersion: "gitleaks@8.30.1",
  engine: "gitleaks",
};

const normalizeAt = (maskEdge: 0 | 1 | 2 | undefined, reveal = false) =>
  normalizeFinding(RAW, {
    path: "src/config.ts",
    detector: "oss",
    reveal,
    ...(maskEdge === undefined ? {} : { maskEdge }),
  });

describe("normalizeFinding mask edge", () => {
  it("masks at the context's edge width", () => {
    expect(normalizeAt(undefined).excerpt).toBe("su…ue [24]");
    expect(normalizeAt(2).excerpt).toBe("su…ue [24]");
    expect(normalizeAt(1).excerpt).toBe("s…e [24]");
    expect(normalizeAt(0).excerpt).toBe("… [24]");
  });

  it("ignores the width under reveal: the raw value is kept for the report", () => {
    ([undefined, 0, 1, 2] as const).forEach((maskEdge) => {
      expect(normalizeAt(maskEdge, true).excerpt).toBe(RAW.excerpt);
    });
  });

  it("never lets the width touch identity: ids do not depend on the excerpt", () => {
    const ids = [undefined, 0, 1, 2].map(
      (maskEdge) => normalizeAt(maskEdge as 0 | 1 | 2 | undefined).id,
    );
    expect(new Set(ids).size).toBe(1);
  });
});
