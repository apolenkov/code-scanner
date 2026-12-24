// Identical files are one group: the findings of every path count, a finding
// that two paths share counts once, repeats inside one path stay.

import { expect, it } from "vitest";

import type { GitleaksFileFinding } from "../gitleaks/gitleaks.adapter.js";
import { mergeFindings } from "./oss-findings.js";

const found = (excerpt: string, startLine: number): GitleaksFileFinding => ({
  kind: "credential-secret",
  excerpt,
  startLine,
  endLine: startLine,
});

const NO_NAMES = { ok: true, matches: [] } as const;

const internalDomain: GitleaksFileFinding = {
  kind: "internal-domain",
  ruleId: "corp-internal-domain",
  excerpt: "d",
  startLine: 1,
  endLine: 1,
};

it("unites the gitleaks findings of every path of a group", () => {
  const byFile = new Map([
    ["b", [found("first", 1), found("first", 1)]],
    ["c", [found("first", 1), found("second", 2)]],
  ]);
  const merged = mergeFindings({
    gitleaksResult: { ok: true, byFile },
    fioResult: NO_NAMES,
    paths: ["a", "b", "c"],
    version: "v",
  });
  expect(merged.map(({ excerpt, span }) => [excerpt, span?.startLine])).toEqual([
    ["first", 1],
    ["first", 1],
    ["second", 2],
  ]);
});

it("keeps the gitleaks raw contract: high confidence, ruleId only when present", () => {
  const merged = mergeFindings({
    gitleaksResult: { ok: true, byFile: new Map([["a", [internalDomain, found("s", 2)]]]) },
    fioResult: NO_NAMES,
    paths: ["a"],
    version: "v",
  });
  expect(merged[0]).toEqual({
    kind: "internal-domain",
    ruleId: "corp-internal-domain",
    excerpt: "d",
    span: { startLine: 1, endLine: 1 },
    confidence: "high",
    detectorVersion: "v",
    engine: "gitleaks",
  });
  expect(merged[1]).not.toHaveProperty("ruleId");
  expect(merged[1]).toMatchObject({ confidence: "high", engine: "gitleaks" });
});

it("treats the rule id as part of the finding identity across paths", () => {
  const twin = (
    ruleId: "corp-confidentiality-marker" | "corp-internal-domain",
  ): GitleaksFileFinding => ({
    kind: "credential-secret",
    ruleId,
    excerpt: "e",
    startLine: 1,
    endLine: 1,
  });
  const byFile = new Map([
    ["b", [twin("corp-confidentiality-marker")]],
    ["c", [twin("corp-internal-domain")]],
  ]);
  const merged = mergeFindings({
    gitleaksResult: { ok: true, byFile },
    fioResult: NO_NAMES,
    paths: ["b", "c"],
    version: "v",
  });
  expect(merged).toHaveLength(2);
});
