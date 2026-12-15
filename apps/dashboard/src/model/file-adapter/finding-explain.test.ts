import { describe, expect, it } from "vitest";

import { explainKind, maskLengthOf } from "./finding-explain.js";

const testCase1 = (): void => {
  expect(maskLengthOf("Во…рь [12]")).toBe(12);
};

const testCase2 = (): void => {
  expect(maskLengthOf("…")).toBeNull();
};

const testCase3 = (): void => {
  KNOWN_KINDS.forEach((kind) => {
    const explained = explainKind(kind);
    expect(explained.why.length).toBeGreaterThan(0);
    expect(explained.fix.length).toBeGreaterThan(0);
  });
};

const testCase4 = (): void => {
  expect(explainKind("mystery-kind", "pi").why).toContain("pi");
};

const KNOWN_KINDS = [
  "person-name",
  "internal-domain",
  "credential-secret",
  "confidentiality-marker",
  "agw-entity",
  "classifier-sensitive",
  "personal-data",
  "corporate-sensitive",
] as const;

describe("maskLengthOf", () => {
  it("parses the length from the masked excerpt", testCase1);

  it("returns null when no length is present", testCase2);
});

describe("explainKind", () => {
  it("covers every known finding kind", testCase3);

  it("falls back to the detector name for unknown kinds", testCase4);
});
