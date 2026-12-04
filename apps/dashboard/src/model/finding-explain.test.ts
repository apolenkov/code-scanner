import { describe, expect, it } from "vitest";

import { explainKind, maskLengthOf } from "./finding-explain.js";

describe("maskLengthOf", () => {
  it("parses the length from the masked excerpt", () => {
    expect(maskLengthOf("Во…рь [12]")).toBe(12);
  });

  it("returns null when no length is present", () => {
    expect(maskLengthOf("…")).toBeNull();
  });
});

describe("explainKind", () => {
  it("covers every known finding kind", () => {
    for (const kind of [
      "person-name",
      "internal-domain",
      "credential-secret",
      "confidentiality-marker",
      "agw-entity",
      "classifier-sensitive",
      "personal-data",
      "corporate-sensitive",
    ]) {
      const explained = explainKind(kind);
      expect(explained.why.length).toBeGreaterThan(0);
      expect(explained.fix.length).toBeGreaterThan(0);
    }
  });

  it("falls back to the detector name for unknown kinds", () => {
    expect(explainKind("mystery-kind", "pi").why).toContain("pi");
  });
});
