// Tests for deterministic SARIF 2.1.0 export and result properties.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

import type {
  Finding,
  PiCoverageSummary,
  PiFindingReview,
  PiReportData,
  PiReviewProvenance,
  RawFindingInput,
} from "@codescan/core";
import { FINDING_KINDS, normalizeFinding } from "@codescan/core";
import { describe, expect, it } from "vitest";

import { renderSarif, TOOL_VERSION } from "./sarif.js";

/** Complete pi block of a Pi-disabled run: zero counters + null
 * provenance, caller-supplied — the report layer never synthesizes it. */
const PI_DISABLED: PiReportData = {
  piCoverage: {
    mode: "full",
    eligible: 0,
    selected: 0,
    checked: 0,
    notSelected: 0,
    errors: 0,
    technicalSkipped: 0,
    calls: 0,
  },
  piProvenance: null,
};

const makeFinding = (path: string, raw: Partial<RawFindingInput> = {}, reveal = false): Finding =>
  normalizeFinding(
    {
      kind: "credential-secret",
      excerpt: "supersecretkey123",
      confidence: "high",
      detectorVersion: "t@1",
      ...raw,
    },
    { path, detector: "oss", reveal },
  );

const results = (input: Parameters<typeof renderSarif>[0]) =>
  renderSarif(input).runs[0]?.results ?? [];

const sarifReview = (findingId: string): PiFindingReview => ({
  sourceId: "pi-0",
  findingId,
  sourceDetector: "oss",
  verdict: "dispute",
  reason: "false-positive",
  span: { startLine: 3, endLine: 5 },
  provenance: {
    providerId: "gateway",
    modelId: "pi-model",
    modelRevision: "unknown",
    routeFingerprint: "unknown",
    detectorVersion: "pi@1",
    contractVersion: "pi-review-v1",
  },
});

const sarifPiMetadata = (): {
  readonly piCoverage: PiCoverageSummary;
  readonly piProvenance: PiReviewProvenance;
} => ({
  piCoverage: {
    mode: "triage",
    threshold: 0.3,
    eligible: 4,
    selected: 2,
    checked: 1,
    notSelected: 2,
    errors: 0,
    technicalSkipped: 1,
    calls: 1,
  },
  piProvenance: {
    providerId: "gateway",
    modelId: "pi-model",
    modelRevision: "unknown",
    routeFingerprint: "route-9f4e",
    detectorVersion: "pi@1",
    contractVersion: "pi-review-v1",
  },
});

const regionTest = (): void => {
  it("emits a region and L-span message for a spanned finding", () => {
    const finding = makeFinding("src/leak.ts", {
      span: { startLine: 3, endLine: 5 },
    });
    const [result] = results({
      findings: [finding],
      target: "/repo",
      reveal: false,
      pi: PI_DISABLED,
    });
    expect(result?.message.text).toContain("src/leak.ts:L3-L5");
    expect(result).toMatchObject({
      ruleId: "credential-secret",
      level: "error",
      locations: [
        {
          physicalLocation: {
            artifactLocation: { uri: "src/leak.ts" },
            region: { startLine: 3, endLine: 5 },
          },
        },
      ],
    });
  });
};

const spanlessTest = (): void => {
  it("marks a spanless finding as file-level and omits the region", () => {
    const finding = makeFinding("src/leak.ts");
    const [result] = results({
      findings: [finding],
      target: "/repo",
      reveal: false,
      pi: PI_DISABLED,
    });
    expect(result?.message.text).toContain("src/leak.ts:file");
    expect(result?.locations[0]?.physicalLocation).not.toHaveProperty("region");
  });
};

const revealRemaskTest = (): void => {
  it("re-masks excerpts when the report is built from a reveal scan", () => {
    const finding = makeFinding("src/leak.ts", { span: { startLine: 1, endLine: 1 } }, true);
    const [result] = results({
      findings: [finding],
      target: "/repo",
      reveal: true,
      pi: PI_DISABLED,
    });
    expect(result?.message.text).not.toContain("supersecretkey123");
  });
};

const revealWidthTest = (): void => {
  it.each([
    [undefined, "su…23 [17]"],
    [2, "su…23 [17]"],
    [1, "s…3 [17]"],
    [0, "… [17]"],
  ] as const)("re-masks a reveal scan at width %s as %j", (maskEdge, expected) => {
    const finding = makeFinding("src/leak.ts", { span: { startLine: 1, endLine: 1 } }, true);
    const [result] = results({
      findings: [finding],
      target: "/repo",
      reveal: true,
      ...(maskEdge === undefined ? {} : { maskEdge }),
      pi: PI_DISABLED,
    });
    expect(result?.message.text).toBe(`src/leak.ts:L1-L1 — ${expected}`);
  });
};

const defaultMaskedTest = (): void => {
  it("leaves a default-mode excerpt as the pipeline masked it, at any width", () => {
    const finding = makeFinding("src/leak.ts", {
      span: { startLine: 1, endLine: 1 },
    });
    ([0, 1, 2] as const).forEach((maskEdge) => {
      const [result] = results({
        findings: [finding],
        target: "/repo",
        reveal: false,
        maskEdge,
        pi: PI_DISABLED,
      });
      expect(result?.message.text).toContain("su…23 [17]");
    });
  });
};

const kindPropertyTest = (): void => {
  it("carries the finding kind into result properties", () => {
    const [result, newKind] = results({
      findings: [makeFinding("a.ts"), makeFinding("b.ts", { kind: "personal-data" })],
      target: "/repo",
      reveal: false,
      pi: PI_DISABLED,
    });
    expect(result?.ruleId).toBe("credential-secret");
    expect(result?.properties).toMatchObject({ kind: "credential-secret" });
    expect(newKind?.properties).toMatchObject({ kind: "personal-data" });
  });
};

const enginePropertyTest = (): void => {
  it("carries optional engines and ruleId into result properties", () => {
    const finding = makeFinding("src/leak.ts", {
      engine: "gitleaks",
      ruleId: "corp-internal-domain",
    });
    const [result] = results({
      findings: [finding],
      target: "/repo",
      reveal: false,
      pi: PI_DISABLED,
    });
    expect(result?.properties).toMatchObject({
      engines: ["gitleaks"],
      detectorRuleId: "corp-internal-domain",
    });
  });
};

const toolVersionManifestTest = (): void => {
  it("keeps TOOL_VERSION equal to the package version", () => {
    const manifest = JSON.parse(
      readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
    ) as { version: string };
    expect(TOOL_VERSION).toBe(manifest.version);
  });
};

const fusedFindingTest = (): void => {
  it("emits one result per path of a fused finding and uses TOOL_VERSION", () => {
    const base = makeFinding("a.ts");
    const fused: Finding = { ...base, paths: ["a.ts", "b.ts"] };
    const doc = renderSarif({
      findings: [fused],
      target: "/repo",
      reveal: false,
      pi: PI_DISABLED,
    });
    expect(
      doc.runs[0]?.results.map((r) => r.locations[0]?.physicalLocation.artifactLocation.uri),
    ).toEqual(["a.ts", "b.ts"]);
    expect(doc.runs[0]?.tool.driver.version).toBe(TOOL_VERSION);
  });
};

const uriEncodingTest = (): void => {
  it("percent-encodes URI segments and resolves them against the file:// SCANROOT", () => {
    // Space, % and # all corrupt a raw path pasted into a URI: "#" cuts
    // a fragment, "%x" mangles the percent, " " is plain invalid.
    const finding = makeFinding("dir/a b%c#d.ts");
    const doc = renderSarif({
      findings: [finding],
      target: "/repo dir#x",
      reveal: false,
      pi: PI_DISABLED,
    });
    const uri = doc.runs[0]?.results[0]?.locations[0]?.physicalLocation.artifactLocation.uri;
    const root = doc.runs[0]?.originalUriBaseIds.SCANROOT.uri;
    expect(uri).toBe("dir/a%20b%25c%23d.ts");
    expect(root).toBe(`${pathToFileURL("/repo dir#x").href}/`);

    // The emitted pair must resolve to the file's real URL.
    expect(new URL(uri ?? "", root ?? "").href).toBe(
      pathToFileURL("/repo dir#x/dir/a b%c#d.ts").href,
    );
  });
};

const assertPiProperties = (
  doc: ReturnType<typeof renderSarif>,
  review: PiFindingReview,
  pi: ReturnType<typeof sarifPiMetadata>,
): void => {
  const run = doc.runs[0];
  expect(run?.properties.piCoverage).toEqual(pi.piCoverage);
  expect(run?.properties).not.toHaveProperty("layaAssessments");
  // Safe provenance — ids/revision/route only; the literal "unknown"
  // revision stays "unknown", never coerced to null or guessed.
  expect(run?.properties.piProvenance).toEqual(pi.piProvenance);
  expect(run?.properties.piProvenance?.modelRevision).toBe("unknown");
  // Result-level reviews: every emitted field is an allowlisted
  // code/id/span/provenance value — no model prose exists in SARIF.
  const reviews = run?.results[0]?.properties.piReviews;
  expect(reviews).toEqual([review]);
  expect(Object.keys(reviews?.[0] ?? {}).toSorted()).toEqual(
    [
      "sourceId",
      "findingId",
      "sourceDetector",
      "verdict",
      "reason",
      "span",
      "provenance",
    ].toSorted(),
  );
  expect(Object.keys(run?.properties ?? {}).toSorted()).toEqual(["piCoverage", "piProvenance"]);
};

const piPropertiesTest = (): void => {
  it("carries allowlisted piReviews in result properties and Pi metadata + provenance in run properties", () => {
    const finding = makeFinding("src/leak.ts", {
      span: { startLine: 3, endLine: 5 },
    });
    const review = sarifReview(finding.id);
    const withReview: Finding = { ...finding, piReviews: [review] };
    const pi = sarifPiMetadata();
    const doc = renderSarif({
      findings: [withReview],
      target: "/repo",
      reveal: false,
      pi,
    });
    assertPiProperties(doc, review, pi);
  });
};

const runPropertiesTest = (): void => {
  it("always emits run properties — null piProvenance marks a Pi-disabled run", () => {
    const doc = renderSarif({
      findings: [makeFinding("a.ts")],
      target: "/repo",
      reveal: false,
      pi: PI_DISABLED,
    });
    // The pi block is a required report input: a Pi-disabled run still
    // documents itself — zero counters, no assessments, null provenance.
    expect(doc.runs[0]?.properties).toEqual({
      piCoverage: PI_DISABLED.piCoverage,
      piProvenance: null,
    });
    expect(doc.runs[0]?.results[0]?.properties).not.toHaveProperty("piReviews");
  });
};

const rulesTest = (): void => {
  it("declares a SARIF rule per finding kind — all eight kinds titled", () => {
    const doc = renderSarif({
      findings: [],
      target: "/repo",
      reveal: false,
      pi: PI_DISABLED,
    });
    const rules = doc.runs[0]?.tool.driver.rules ?? [];
    expect(rules.map((rule) => rule.id)).toEqual([...FINDING_KINDS]);
    rules.forEach((rule) => {
      expect(typeof rule.name).toBe("string");
      expect(rule.name.length).toBeGreaterThan(0);
      expect(rule.shortDescription.text).toBe(rule.name);
    });
    expect(rules.find((rule) => rule.id === "personal-data")?.name).toBe("Other personal data");
    expect(rules.find((rule) => rule.id === "corporate-sensitive")?.name).toBe(
      "Sensitive corporate information",
    );
  });
};

const scanRootSlashTest = (): void => {
  it("keeps the SCANROOT a base when the target already ends in a slash", () => {
    const doc = renderSarif({
      findings: [makeFinding("a.ts")],
      target: "/repo/",
      reveal: false,
      pi: PI_DISABLED,
    });
    expect(doc.runs[0]?.originalUriBaseIds.SCANROOT.uri).toBe(pathToFileURL("/repo/").href);
    expect(
      new URL(
        doc.runs[0]?.results[0]?.locations[0]?.physicalLocation.artifactLocation.uri ?? "",
        doc.runs[0]?.originalUriBaseIds.SCANROOT.uri,
      ).href,
    ).toBe(pathToFileURL("/repo/a.ts").href);
  });
};

describe("renderSarif", () => {
  regionTest();
  spanlessTest();
  revealRemaskTest();
  revealWidthTest();
  defaultMaskedTest();
  kindPropertyTest();
  enginePropertyTest();
  toolVersionManifestTest();
  fusedFindingTest();
  uriEncodingTest();
  piPropertiesTest();
  runPropertiesTest();
  rulesTest();
  scanRootSlashTest();
});

describe("artifact URI file identity", () => {
  it("resolves a literal backslash to the original native file", () => {
    const path = String.raw`src/a\b.ts`;
    const doc = renderSarif({
      findings: [makeFinding(path)],
      target: "/repo",
      reveal: false,
      pi: PI_DISABLED,
    });
    const run = doc.runs[0];
    const uri = run?.results[0]?.locations[0]?.physicalLocation.artifactLocation.uri;
    expect(new URL(uri ?? "", run?.originalUriBaseIds.SCANROOT.uri).href).toBe(
      pathToFileURL(`/repo/${path}`).href,
    );
  });
});

describe("SARIF span validation", () => {
  it("drops a region whose range cannot be true", () => {
    // endLine < startLine is a broken span: publishing it would make the
    // consumer highlight an inverted range.
    const finding = makeFinding("src/a.ts", {
      span: { startLine: 9, endLine: 2 },
    });
    const doc = renderSarif({
      findings: [finding],
      target: "/repo",
      reveal: false,
      pi: PI_DISABLED,
    });
    expect(doc.runs[0]?.results[0]?.locations[0]?.physicalLocation.region).toBeUndefined();
  });
});
