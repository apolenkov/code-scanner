import { describe, expect, it } from "vitest";

import type { FindingKind } from "./finding-kind.js";
import { FINDING_KINDS, isOssTool, kindFromAgwType, OSS_TOOLS } from "./finding-kind.js";

describe("FINDING_KINDS", () => {
  it("lists all eight kinds in spec order", () => {
    expect(FINDING_KINDS).toEqual([
      "person-name",
      "internal-domain",
      "credential-secret",
      "confidentiality-marker",
      "agw-entity",
      "classifier-sensitive",
      "personal-data",
      "corporate-sensitive",
    ]);
  });
});

describe("kindFromAgwType", () => {
  it.each<[string, FindingKind]>([
    ["PERSON", "person-name"],
    // Known-but-unmapped AGW entity types collapse to the generic kind.
    ["EMAIL", "agw-entity"],
    ["PHONE_NUMBER", "agw-entity"],
    ["LOCATION", "agw-entity"],
    ["ORGANIZATION", "agw-entity"],
    // Unknown, empty and lowercase types all take the fallback branch.
    ["SOMETHING_ELSE", "agw-entity"],
    ["person", "agw-entity"],
    ["", "agw-entity"],
    // Prototype-polluting keys must not leak through the table.
    ["toString", "agw-entity"],
    ["constructor", "agw-entity"],
  ])("maps %j → %j", (agwType, expected) => {
    expect(kindFromAgwType(agwType)).toBe(expected);
  });

  it("always returns a member of FINDING_KINDS", () => {
    const samples = ["PERSON", "EMAIL", "IP_ADDRESS", "", "whatever"];
    samples.forEach((sample) => {
      expect(FINDING_KINDS).toContain(kindFromAgwType(sample));
    });
  });
});

describe("OSS_TOOLS", () => {
  it("accepts only supported tool names at the input boundary", () => {
    expect(isOssTool("fio")).toBe(true);
    expect(isOssTool("unknown")).toBe(false);
    expect(isOssTool(null)).toBe(false);
  });

  it("lists the oss sub-tools in the fixed order", () => {
    expect(OSS_TOOLS).toEqual(["gitleaks", "fio"]);
  });
});
