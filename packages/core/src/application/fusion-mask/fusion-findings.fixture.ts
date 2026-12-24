import type { Finding } from "../../domain/finding/finding.js";
import type { RawFindingInput } from "./fusion.service.js";

export const finding = (overrides: Partial<Finding>): Finding => ({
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

const PI_PROVENANCE = {
  providerId: "pi-provider",
  modelId: "pi-model",
  modelRevision: "rev-1",
  routeFingerprint: "route-1",
  detectorVersion: "pi@1.0.0",
  contractVersion: "pi-review-v1",
} as const;

interface PiReviewFixture {
  readonly sourceId: string;
  readonly findingId: string;
  readonly sourceDetector: "pi";
  readonly verdict: "confirm" | "dispute";
  readonly reason: "supported";
  readonly span: { readonly startLine: number; readonly endLine: number };
  readonly provenance: typeof PI_PROVENANCE;
}

export const piReview = (verdict: "confirm" | "dispute"): PiReviewFixture => ({
  sourceId: "pi-source",
  findingId: "f-0",
  sourceDetector: "pi",
  verdict,
  reason: "supported",
  span: { startLine: 1, endLine: 5 },
  provenance: PI_PROVENANCE,
});

export const NORMALIZE_RAW: RawFindingInput = {
  kind: "credential-secret",
  excerpt: "super-secret-token-value",
  span: { startLine: 7, endLine: 7 },
  confidence: "high",
  detectorVersion: "gitleaks@8.30.1",
  engine: "gitleaks",
};

export const VALID_RAW = {
  kind: "credential-secret",
  excerpt: "x",
  confidence: "high",
  detectorVersion: "oss@1.0.0",
};

export const PROVENANCE_RAW: RawFindingInput = {
  kind: "person-name",
  excerpt: "Ivan",
  confidence: "low",
  detectorVersion: "oss@1.0.0",
};

export const PROVENANCE_CONTEXT = { path: "src/a.ts", detector: "oss", reveal: false };
