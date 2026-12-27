// Renders the deterministic SARIF 2.1.0 export of scan findings.
import { sep } from "node:path";
import { pathToFileURL } from "node:url";

import type { Finding, MaskEdge, PiFindingReview, PiReportData, Severity } from "@codescan/core";
import { FINDING_KINDS, maskExcerpt } from "@codescan/core";

import { KIND_TITLES } from "./remediation.js";

/** SARIF 2.1.0 export (spec catalog-report: "report directory contents") —
 * the same findings as findings.json in the format CI/code-scanning
 * pipelines ingest. Deterministic: no timestamps, findings keep the
 * pipeline's order. SECURITY: like remediation-plan.md the artifact may
 * leave the perimeter — message text carries the masked excerpt only,
 * re-masked when the scan ran with --reveal. */

const SARIF_VERSION = "2.1.0";
const SARIF_SCHEMA = "https://json.schemastore.org/sarif-2.1.0.json";
const TOOL_NAME = "code-scanner";

/** SARIF `level`: high → error, medium → warning, low → note. */
const LEVEL_OF: Readonly<Record<Severity, string>> = {
  high: "error",
  medium: "warning",
  low: "note",
};

const safeExcerpt = (finding: Finding, reveal: boolean, maskEdge?: MaskEdge): string =>
  reveal ? maskExcerpt(finding.excerpt, false, maskEdge) : finding.excerpt;

const spanLabel = (finding: Finding): string =>
  finding.span === undefined
    ? "file"
    : `L${String(finding.span.startLine)}-L${String(finding.span.endLine)}`;

// artifactLocation.uri is a URI reference — each path segment is
// percent-encoded while '/' separators stay literal, so a space, '%' or
// '#' in a file path cannot corrupt resolution against uriBaseId.
const artifactUri = (path: string): string =>
  // Native separators and traversal segments are normalized away: a
  // SARIF consumer resolves the uri against the scan root.
  path
    .split(sep === "\\" ? /[\\/]+/ : /\/+/)
    .filter((segment) => segment !== "" && segment !== "." && segment !== "..")
    .map(encodeURIComponent)
    .join("/");

/** A span only becomes a SARIF region when it is a plausible 1-based range;
 * a malformed one is dropped rather than published as fact. */
const spanRegion = (finding: Finding): { region?: unknown } => {
  const span = finding.span;
  if (
    span === undefined ||
    !Number.isSafeInteger(span.startLine) ||
    !Number.isSafeInteger(span.endLine) ||
    span.startLine < 1 ||
    span.endLine < span.startLine
  ) {
    return {};
  }
  return { region: { startLine: span.startLine, endLine: span.endLine } };
};

const physicalLocation = (finding: Finding, path: string) => ({
  artifactLocation: { uri: artifactUri(path), uriBaseId: "SCANROOT" },
  ...spanRegion(finding),
});

/** Allowlisted Pi review projection for SARIF properties. The review
 * contract is already quote-free; the explicit field list keeps any
 * future free-text field from leaking into a CI artifact. */
const piReviewProperties = (review: PiFindingReview) => ({
  sourceId: review.sourceId,
  findingId: review.findingId,
  sourceDetector: review.sourceDetector,
  verdict: review.verdict,
  reason: review.reason,
  span: review.span,
  provenance: review.provenance,
});

const resultProperties = (finding: Finding) => ({
  kind: finding.kind,
  severity: finding.severity,
  confidence: finding.confidence,
  detectors: finding.detectors,
  ...(finding.engines === undefined ? {} : { engines: finding.engines }),
  ...(finding.ruleId === undefined ? {} : { detectorRuleId: finding.ruleId }),
  detectorVersion: finding.detectorVersion,
  ...(finding.piReviews === undefined
    ? {}
    : { piReviews: finding.piReviews.map(piReviewProperties) }),
});

interface ResultRenderOptions {
  readonly reveal: boolean;
  readonly maskEdge?: MaskEdge | undefined;
}

const toResult = (finding: Finding, path: string, options: ResultRenderOptions) => ({
  ruleId: finding.kind,
  level: LEVEL_OF[finding.severity],
  message: {
    text: `${path}:${spanLabel(finding)} — ${safeExcerpt(finding, options.reveal, options.maskEdge)}`,
  },
  locations: [{ physicalLocation: physicalLocation(finding, path) }],
  partialFingerprints: {
    "code-scanner/finding-id": finding.id,
  },
  properties: resultProperties(finding),
});

/** Driver version stamped into the SARIF — kept in sync with
 * package.json manually (no runtime package.json read: fragile in dist). */
export const TOOL_VERSION = "0.4.0";

// pathToFileURL quotes the target correctly for the platform (spaces,
// '%', '#'); the trailing slash keeps the base a directory that
// relative artifact URIs resolve against.
const scanRootUri = (target: string): string => {
  const href = pathToFileURL(target).href;
  return href.endsWith("/") ? href : `${href}/`;
};

export interface SarifInput {
  readonly findings: readonly Finding[];
  readonly target: string;
  readonly reveal: boolean;
  /** Mask width for the re-masking under `reveal`; absent means 2. */
  readonly maskEdge?: MaskEdge | undefined;
  readonly toolVersion?: string;
  /** Required run-level metadata, emitted under run.properties: the
   * pi selection counters/calls and safe run provenance — allowlisted DTO fields only, never file text,
   * prompts or model prose. `piProvenance` is null only for a
   * Pi-disabled run; an unattested revision stays literal "unknown". */
  readonly pi: PiReportData;
}

const sarifRules = () =>
  FINDING_KINDS.map((kind) => ({
    id: kind,
    name: KIND_TITLES[kind],
    shortDescription: { text: KIND_TITLES[kind] },
  }));

const buildSarifDocument = (input: SarifInput) => ({
  $schema: SARIF_SCHEMA,
  version: SARIF_VERSION,
  runs: [
    {
      tool: {
        driver: {
          name: TOOL_NAME,
          version: input.toolVersion ?? TOOL_VERSION,
          informationUri: "https://github.com/apolenkov/code-scanner",
          rules: sarifRules(),
        },
      },
      // One result per finding×path — a fused finding that spans a dedup
      // group surfaces at every location it occupies.
      results: input.findings.flatMap((finding) =>
        finding.paths.map((path) => toResult(finding, path, input)),
      ),
      originalUriBaseIds: {
        SCANROOT: { uri: scanRootUri(input.target) },
      },
      properties: {
        piCoverage: input.pi.piCoverage,
        piProvenance: input.pi.piProvenance,
      },
    },
  ],
});

export const renderSarif = (input: SarifInput): ReturnType<typeof buildSarifDocument> =>
  buildSarifDocument(input);
