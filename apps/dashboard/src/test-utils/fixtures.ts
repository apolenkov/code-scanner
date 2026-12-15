import type { FileVerdict, Finding } from "@codescan/core";

import type { ApiFileRow, ApiScanDetail, ApiScanSummary } from "../api/types.js";
import type { UrlState } from "../model/tools-summary/url-state.js";

/** Shared fixtures for dashboard tests — plain factories, no I/O. */

const SHA256_LENGTH = 64;

export const makeDefaultUrlState = (): UrlState => ({
  view: "history",
  scan: null,
  group: "kind",
  sort: "severity",
  kind: null,
  detector: null,
  severity: null,
  verdict: null,
  q: null,
  tq: null,
  file: null,
  repo: null,
  path: null,
  streams: [],
  deadline: null,
  resume: null,
  add: null,
});

export const makeFinding = (overrides: Partial<Finding> = {}): Finding => ({
  id: "aaaaaaaaaaaaaaaa",
  paths: ["src/a.ts"],
  kind: "person-name",
  detectors: ["oss"],
  severity: "medium",
  excerpt: "Iv**ov",
  confidence: "medium",
  detectorVersion: "oss@0.1.0",
  ...overrides,
});

export const makeFile = (
  overrides: { path: string; findingIds?: readonly string[] } & Partial<
    Extract<FileVerdict, { verdict: "flagged" }>
  > = { path: "src/a.ts" },
): FileVerdict => ({
  verdict: "flagged",
  findingIds: [],
  ...overrides,
});

export const makeApiFile = (
  overrides: Partial<ApiFileRow> & { readonly path: string },
): ApiFileRow => ({
  sha256: "a".repeat(SHA256_LENGTH),
  verdict: "flagged",
  streams: { oss: "checked" },
  ...overrides,
});

export const makeScanSummary = (overrides: Partial<ApiScanSummary> = {}): ApiScanSummary => ({
  id: "scan-1",
  targetDir: "/home/op/erp-monolith",
  repoName: "erp-monolith",
  head: "a91c3f",
  startedAt: Date.parse("2026-09-22T23:04:00.000Z"),
  status: "completed",
  streams: ["oss"],
  progress: { done: 1284, total: 1284 },
  counts: { findings: 118, flagged: 40, files: 1284 },
  ...overrides,
});

export const makeScanDetail = (overrides: Partial<ApiScanDetail> = {}): ApiScanDetail => ({
  ...makeScanSummary(),
  coverage: {},
  usage: null,
  configHash: "fixture-config",
  request: { streams: ["oss"] },
  reveal: false,
  addedStreams: [],
  runs: [],
  activeJob: null,
  staleFindings: 0,
  ...overrides,
});
