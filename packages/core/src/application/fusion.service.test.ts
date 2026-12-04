import { describe, expect, it } from "vitest";

import type { Finding } from "../domain/finding.js";
import { stableFindingId } from "../domain/finding.js";
import type { RawFindingInput } from "./fusion.service.js";
import {
  fuseFindings,
  isValidRawFinding,
  normalizeFinding,
  severityFor,
} from "./fusion.service.js";

const finding = (overrides: Partial<Finding>): Finding => ({
  id: "f-0",
  paths: ["src/a.ts"],
  kind: "person-name",
  detectors: ["oss"],
  severity: "low",
  excerpt: "Ив…в:11",
  confidence: "low",
  detectorVersion: "oss@1.0.0",
  ...overrides,
});

describe("severityFor", () => {
  it("maps kind to its base severity (spec: credential/marker high, domain medium, name/agw low)", () => {
    expect(severityFor("credential-secret", "low")).toBe("high");
    expect(severityFor("confidentiality-marker", "low")).toBe("high");
    expect(severityFor("internal-domain", "low")).toBe("medium");
    expect(severityFor("person-name", "low")).toBe("low");
    expect(severityFor("agw-entity", "low")).toBe("low");
    expect(severityFor("classifier-sensitive", "low")).toBe("medium");
    expect(severityFor("classifier-sensitive", "high")).toBe("high");
    expect(severityFor("personal-data", "low")).toBe("low");
    expect(severityFor("corporate-sensitive", "low")).toBe("medium");
  });

  it("raises severity with confidence — never below the kind base", () => {
    // roster/agw/pi-confirm lifts a person-name to medium/high (design D7).
    expect(severityFor("person-name", "medium")).toBe("medium");
    expect(severityFor("person-name", "high")).toBe("high");
    expect(severityFor("internal-domain", "high")).toBe("high");
    expect(severityFor("corporate-sensitive", "high")).toBe("high");
    // low confidence cannot pull a base severity down.
    expect(severityFor("credential-secret", "high")).toBe("high");
    expect(severityFor("agw-entity", "high")).toBe("high");
  });
});

describe("normalizeFinding", () => {
  const RAW: RawFindingInput = {
    kind: "credential-secret",
    excerpt: "super-secret-token-value",
    span: { startLine: 7, endLine: 7 },
    confidence: "high",
    detectorVersion: "gitleaks@8.30.1",
    engine: "gitleaks",
  };

  it("produces a normalized Finding with a stable id", () => {
    const result = normalizeFinding(RAW, {
      path: "src/config.ts",
      detector: "oss",
      reveal: false,
    });
    expect(result.id).toBe(
      stableFindingId("src/config.ts", "credential-secret", 7, "oss"),
    );
    expect(result.paths).toEqual(["src/config.ts"]);
    expect(result.detectors).toEqual(["oss"]);
    expect(result.engines).toEqual(["gitleaks"]);
    expect(result.severity).toBe("high");
    expect(result.confidence).toBe("high");
    expect(result.detectorVersion).toBe("gitleaks@8.30.1");
    expect(result.span).toEqual({ startLine: 7, endLine: 7 });
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
  });

  it("does not expose an unsupported engine id from raw detector output", () => {
    const unsafeRaw = {
      ...RAW,
      engine: "file:///private/repo",
    } as unknown as RawFindingInput;

    const result = normalizeFinding(unsafeRaw, {
      path: "src/config.ts",
      detector: "oss",
      reveal: false,
    });

    expect(result.engines).toBeUndefined();
  });

  it("keeps only an allowlisted rule id without changing the stable id", () => {
    const result = normalizeFinding(
      { ...RAW, ruleId: "corp-internal-domain" },
      { path: "src/config.ts", detector: "oss", reveal: false },
    );
    expect(result.ruleId).toBe("corp-internal-domain");
    expect(result.id).toBe(
      stableFindingId("src/config.ts", "credential-secret", 7, "oss"),
    );

    const unsafe = normalizeFinding(
      { ...RAW, ruleId: "third-party-rule" },
      { path: "src/config.ts", detector: "oss", reveal: false },
    );
    expect(unsafe.ruleId).toBeUndefined();
  });

  it("masks the excerpt by default and keeps it raw under reveal", () => {
    const masked = normalizeFinding(RAW, {
      path: "src/config.ts",
      detector: "oss",
      reveal: false,
    });
    expect(masked.excerpt).toBe("su…ue [24]");
    expect(masked.excerpt).not.toContain("secret-token");
    const revealed = normalizeFinding(RAW, {
      path: "src/config.ts",
      detector: "oss",
      reveal: true,
    });
    expect(revealed.excerpt).toBe("super-secret-token-value");
  });

  it("computes the file-level id (startLine 0) and omits span for spanless input", () => {
    const { span: _span, ...spanless } = RAW;
    const result = normalizeFinding(spanless, {
      path: "src/b.ts",
      detector: "pi",
      reveal: false,
    });
    expect("span" in result).toBe(false);
    expect(result.id).toBe(
      stableFindingId("src/b.ts", "credential-secret", 0, "pi"),
    );
  });

  // detectorVersion is adapter-controlled text that persists — a
  // hostile value (control bytes, unbounded length) collapses to 'unknown'.
  it.each([
    ["a control character", "v1\ninjected"],
    ["a non-ASCII payload", "versión☃"],
    ["an overlong value", `v${"x".repeat(300)}`],
    ["a non-string", 7],
  ])("clamps detectorVersion carrying %s to 'unknown'", (_label, version) => {
    const result = normalizeFinding(
      { ...RAW, detectorVersion: version } as RawFindingInput,
      { path: "src/a.ts", detector: "oss", reveal: false },
    );
    expect(result.detectorVersion).toBe("unknown");
  });
});

describe("fuseFindings", () => {
  it("returns a single finding untouched", () => {
    const single = finding({ id: "keep-me" });
    const result = fuseFindings([single]);
    expect(result).toHaveLength(1);
    expect(result[0]).toBe(single);
  });

  it("merges two detectors confirming the same span (spec scenario)", () => {
    const oss = finding({
      detectors: ["oss"],
      detectorVersion: "oss@1.0.0",
      span: { startLine: 3, endLine: 3 },
      excerpt: "Iv…v:7",
      confidence: "low",
      severity: "low",
    });
    const pi = finding({
      detectors: ["pi"],
      detectorVersion: "pi@0.87.0",
      span: { startLine: 3, endLine: 3 },
      excerpt: "Iv…v:7",
      confidence: "low",
      severity: "low",
    });
    const result = fuseFindings([pi, oss]);
    expect(result).toHaveLength(1);
    const merged = result[0];
    expect(merged?.detectors).toEqual(["oss", "pi"]);
    // A multi-detector merge raises confidence: low → medium.
    expect(merged?.confidence).toBe("medium");
    // Severity derives from kind+confidence after the boost (spec
    // "severity and confidence"): person-name at medium-confidence →
    // medium, not max(low,low).
    expect(merged?.severity).toBe("medium");
    expect(merged?.detectorVersion).toBe("oss@1.0.0+pi@0.87.0");
    expect(merged?.id).toBe(
      stableFindingId("src/a.ts", "person-name", 3, "oss"),
    );
  });

  it("unions known engines in sorted order without guessing missing provenance", () => {
    const gitleaks = finding({
      engines: ["gitleaks"],
      span: { startLine: 3, endLine: 3 },
    });
    const fio = finding({
      engines: ["fio"],
      span: { startLine: 3, endLine: 3 },
    });
    const legacy = finding({
      id: "legacy",
      span: { startLine: 3, endLine: 3 },
    });

    expect(fuseFindings([fio, legacy, gitleaks])[0]?.engines).toEqual([
      "fio",
      "gitleaks",
    ]);
    expect(fuseFindings([legacy])[0]?.engines).toBeUndefined();
  });

  it("preserves a single safe rule ID and omits conflicting IDs", () => {
    const base = finding({
      kind: "internal-domain",
      span: { startLine: 3, endLine: 3 },
    });
    const withRule: Finding = {
      ...base,
      ruleId: "corp-internal-domain",
    };
    const legacy = { ...base, id: "legacy-rule" };
    expect(fuseFindings([legacy, withRule])[0]?.ruleId).toBe(
      "corp-internal-domain",
    );

    const conflict: Finding = {
      ...base,
      id: "conflicting-rule",
      ruleId: "corp-confidentiality-marker",
    };
    expect(fuseFindings([withRule, conflict])[0]?.ruleId).toBeUndefined();
  });

  it("does not merge different kinds on the same span", () => {
    const person = finding({ kind: "person-name" });
    const marker = finding({
      kind: "confidentiality-marker",
      detectors: ["pi"],
    });
    const both = { startLine: 5, endLine: 5 };
    const result = fuseFindings([
      { ...person, span: both },
      { ...marker, span: both },
    ]);
    expect(result).toHaveLength(2);
  });

  it("does not merge adjacent non-overlapping spans of the same kind", () => {
    const first = finding({ span: { startLine: 1, endLine: 3 } });
    const second = finding({ span: { startLine: 4, endLine: 6 } });
    const result = fuseFindings([first, second]);
    expect(result).toHaveLength(2);
  });

  it("merges touching spans and unions the span (inclusive bounds)", () => {
    const first = finding({ span: { startLine: 1, endLine: 3 } });
    const second = finding({
      detectors: ["pi"],
      span: { startLine: 3, endLine: 5 },
    });
    const result = fuseFindings([first, second]);
    expect(result).toHaveLength(1);
    expect(result[0]?.span).toEqual({ startLine: 1, endLine: 5 });
  });

  it("merges transitively chained overlaps into one cluster", () => {
    const result = fuseFindings([
      finding({ span: { startLine: 1, endLine: 2 } }),
      finding({ span: { startLine: 3, endLine: 4 } }),
      finding({ detectors: ["pi"], span: { startLine: 2, endLine: 3 } }),
    ]);
    expect(result).toHaveLength(1);
    expect(result[0]?.span).toEqual({ startLine: 1, endLine: 4 });
    expect(result[0]?.detectors).toEqual(["oss", "pi"]);
  });

  it("merges spanless findings of the same kind+file (file-level)", () => {
    const result = fuseFindings([
      finding({ detectors: ["oss"] }),
      finding({ detectors: ["pi"], severity: "high", confidence: "high" }),
    ]);
    expect(result).toHaveLength(1);
    expect("span" in (result[0] ?? {})).toBe(false);
    expect(result[0]?.detectors).toEqual(["oss", "pi"]);
    expect(result[0]?.severity).toBe("high");
    expect(result[0]?.confidence).toBe("high");
  });

  it("does not merge a spanless finding with a spanned one", () => {
    const result = fuseFindings([
      finding({}),
      finding({ detectors: ["pi"], span: { startLine: 1, endLine: 1 } }),
    ]);
    expect(result).toHaveLength(2);
  });

  it("never merges findings from different files", () => {
    const result = fuseFindings([
      finding({ paths: ["src/a.ts"], span: { startLine: 1, endLine: 1 } }),
      finding({
        detectors: ["pi"],
        paths: ["src/b.ts"],
        span: { startLine: 1, endLine: 1 },
      }),
    ]);
    expect(result).toHaveLength(2);
  });

  it("keeps the union of paths of merged findings, sorted", () => {
    const result = fuseFindings([
      finding({ paths: ["src/a.ts", "docs/d.md"] }),
      finding({ detectors: ["pi"], paths: ["src/a.ts", "docs/b.md"] }),
    ]);
    expect(result).toHaveLength(1);
    expect(result[0]?.paths).toEqual(["docs/b.md", "docs/d.md", "src/a.ts"]);
  });

  it("keeps max severity and the highest confidence", () => {
    const result = fuseFindings([
      finding({ severity: "high", confidence: "high" }),
      finding({ detectors: ["pi"], severity: "low", confidence: "low" }),
    ]);
    expect(result[0]?.severity).toBe("high");
    expect(result[0]?.confidence).toBe("high");
  });

  it("keeps the longest excerpt, tie-broken deterministically", () => {
    const result = fuseFindings([
      finding({ excerpt: "aa…bb [10]" }),
      finding({ detectors: ["pi"], excerpt: "x" }),
    ]);
    expect(result[0]?.excerpt).toBe("aa…bb [10]");
    const tie = fuseFindings([
      finding({ excerpt: "bb" }),
      finding({ detectors: ["pi"], excerpt: "aa" }),
    ]);
    expect(tie[0]?.excerpt).toBe("aa");
  });

  it("is deterministic under input permutation", () => {
    const a = finding({ id: "a", span: { startLine: 1, endLine: 2 } });
    const b = finding({
      id: "b",
      detectors: ["pi"],
      span: { startLine: 2, endLine: 5 },
    });
    const c = finding({ id: "c", kind: "internal-domain" });
    const d = finding({ id: "d", paths: ["src/z.ts"], detectors: ["agw"] });
    const forward = fuseFindings([a, b, c, d]);
    const reverse = fuseFindings([d, c, b, a]);
    expect(forward).toEqual(reverse);
    expect(forward.map((f) => f.paths[0])).toEqual(
      [...forward.map((f) => f.paths[0])].sort(),
    );
  });

  it("does not mutate the input array or findings", () => {
    const input = [
      finding({ span: { startLine: 1, endLine: 2 } }),
      finding({ detectors: ["pi"], span: { startLine: 2, endLine: 4 } }),
    ];
    const snapshot = JSON.stringify(input);
    fuseFindings(input);
    expect(JSON.stringify(input)).toBe(snapshot);
  });

  it("rejects findings with empty paths or detectors — contract violation", () => {
    expect(() => fuseFindings([finding({ paths: [] })])).toThrow(/empty/);
    expect(() => fuseFindings([finding({ detectors: [] })])).toThrow(/empty/);
  });

  it("resolves duplicate piReviews sourceIds to the cautious verdict, order-free", () => {
    const provenance = {
      providerId: "pi-provider",
      modelId: "pi-model",
      modelRevision: "rev-1",
      routeFingerprint: "route-1",
      detectorVersion: "pi@1.0.0",
      contractVersion: "pi-review-v1",
    } as const;
    const review = (verdict: "confirm" | "dispute") => ({
      sourceId: "pi-source",
      findingId: "f-0",
      sourceDetector: "pi" as const,
      verdict,
      reason: "supported" as const,
      span: { startLine: 1, endLine: 5 },
      provenance,
    });
    const confirmed = finding({
      detectors: ["oss"],
      span: { startLine: 1, endLine: 5 },
      piReviews: [review("confirm")],
    });
    const disputed = finding({
      detectors: ["pi"],
      span: { startLine: 3, endLine: 8 },
      piReviews: [review("dispute")],
    });
    const [forward] = fuseFindings([confirmed, disputed]);
    const [reverse] = fuseFindings([disputed, confirmed]);
    expect(forward?.piReviews).toHaveLength(1);
    expect(forward?.piReviews?.[0]?.verdict).toBe("confirm");
    expect(reverse?.piReviews).toEqual(forward?.piReviews);
  });
});

describe("isValidRawFinding", () => {
  const VALID = {
    kind: "credential-secret",
    excerpt: "x",
    confidence: "high",
    detectorVersion: "oss@1.0.0",
  };

  it("accepts a well-formed raw finding with and without a span", () => {
    expect(isValidRawFinding(VALID)).toBe(true);
    expect(
      isValidRawFinding({ ...VALID, span: { startLine: 2, endLine: 4 } }),
    ).toBe(true);
  });

  it("rejects non-objects without throwing", () => {
    for (const input of [undefined, null, "finding", 7, true]) {
      expect(isValidRawFinding(input)).toBe(false);
    }
  });

  it("rejects an unknown or missing kind", () => {
    expect(isValidRawFinding({ ...VALID, kind: "made-up" })).toBe(false);
    expect(isValidRawFinding({ ...VALID, kind: undefined })).toBe(false);
  });

  it("rejects an unknown or missing confidence", () => {
    expect(isValidRawFinding({ ...VALID, confidence: "certain" })).toBe(false);
    expect(isValidRawFinding({ ...VALID, confidence: undefined })).toBe(false);
  });

  it("rejects a non-string excerpt", () => {
    expect(isValidRawFinding({ ...VALID, excerpt: 5 })).toBe(false);
    expect(isValidRawFinding({ ...VALID, excerpt: undefined })).toBe(false);
  });

  it("rejects a malformed span but not an absent one", () => {
    expect(
      isValidRawFinding({ ...VALID, span: { startLine: 0, endLine: 1 } }),
    ).toBe(false);
    expect(
      isValidRawFinding({ ...VALID, span: { startLine: 5, endLine: 2 } }),
    ).toBe(false);
    expect(isValidRawFinding({ ...VALID, span: null })).toBe(false);
    expect(isValidRawFinding({ ...VALID, span: undefined })).toBe(true);
  });
});

describe("normalizeFinding optional provenance", () => {
  const RAW: RawFindingInput = {
    kind: "person-name",
    excerpt: "Ivan",
    confidence: "low",
    detectorVersion: "oss@1.0.0",
  };
  const CONTEXT = { path: "src/a.ts", detector: "oss", reveal: false };

  it("omits engines and ruleId when the raw finding carries none", () => {
    const result = normalizeFinding(RAW, CONTEXT);
    expect(Object.keys(result)).not.toContain("engines");
    expect(Object.keys(result)).not.toContain("ruleId");
  });

  it("omits engines and ruleId when the raw values are not allowlisted", () => {
    const result = normalizeFinding(
      {
        ...RAW,
        engine: "unknown-engine",
        ruleId: "not-a-rule",
      } as unknown as RawFindingInput,
      CONTEXT,
    );
    expect(Object.keys(result)).not.toContain("engines");
    expect(Object.keys(result)).not.toContain("ruleId");
  });
});

describe("fuseFindings boundaries", () => {
  it("keeps the confidence of a cluster confirmed by a single detector", () => {
    const [merged, ...rest] = fuseFindings([
      finding({ id: "a", span: { startLine: 1, endLine: 4 } }),
      finding({ id: "b", span: { startLine: 3, endLine: 6 } }),
    ]);
    expect(rest).toHaveLength(0);
    expect(merged?.detectors).toEqual(["oss"]);
    expect(merged?.confidence).toBe("low");
    expect(merged?.severity).toBe("low");
  });

  it("derives the merged id from the alphabetically first detector, not the input order", () => {
    const [merged] = fuseFindings([
      finding({
        id: "a",
        detectors: ["pi"],
        span: { startLine: 2, endLine: 2 },
      }),
      finding({
        id: "b",
        detectors: ["agw"],
        span: { startLine: 2, endLine: 2 },
      }),
    ]);
    expect(merged?.id).toBe(
      stableFindingId("src/a.ts", "person-name", 2, "agw"),
    );
  });

  it("omits engines and piReviews from a merge that has none", () => {
    const [merged] = fuseFindings([
      finding({ id: "a", span: { startLine: 1, endLine: 2 } }),
      finding({
        id: "b",
        detectors: ["pi"],
        span: { startLine: 2, endLine: 3 },
      }),
    ]);
    expect(Object.keys(merged ?? {})).not.toContain("engines");
    expect(Object.keys(merged ?? {})).not.toContain("piReviews");
    expect(Object.keys(merged ?? {})).not.toContain("ruleId");
  });

  it("picks the longer excerpt even when a shorter one sorts first", () => {
    const [merged] = fuseFindings([
      finding({ id: "a", excerpt: "aa", span: { startLine: 1, endLine: 2 } }),
      finding({ id: "b", excerpt: "zzz", span: { startLine: 2, endLine: 3 } }),
    ]);
    expect(merged?.excerpt).toBe("zzz");
    const [reversed] = fuseFindings([
      finding({ id: "b", excerpt: "zzz", span: { startLine: 2, endLine: 3 } }),
      finding({ id: "a", excerpt: "aa", span: { startLine: 1, endLine: 2 } }),
    ]);
    expect(reversed?.excerpt).toBe("zzz");
  });

  it("orders output by path, then kind, then start line", () => {
    const out = fuseFindings([
      finding({
        id: "e",
        paths: ["src/b.ts"],
        span: { startLine: 1, endLine: 1 },
      }),
      finding({
        id: "d",
        kind: "internal-domain",
        span: { startLine: 1, endLine: 1 },
      }),
      finding({ id: "c", span: { startLine: 9, endLine: 9 } }),
      finding({ id: "b", span: { startLine: 2, endLine: 2 } }),
      finding({ id: "a" }),
    ]);
    expect(out.map((f) => f.id)).toEqual(["d", "a", "b", "c", "e"]);
  });

  it("sorts a spanless finding before a spanned one regardless of input order", () => {
    const spanned = finding({ id: "s", span: { startLine: 5, endLine: 6 } });
    const spanless = finding({ id: "z" });
    expect(fuseFindings([spanned, spanless]).map((f) => f.id)).toEqual([
      "z",
      "s",
    ]);
    expect(fuseFindings([spanless, spanned]).map((f) => f.id)).toEqual([
      "z",
      "s",
    ]);
  });
});
