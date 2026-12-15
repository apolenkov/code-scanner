// Identical files are one group: the findings of every path count, a finding
// that two paths share counts once, repeats inside one path stay.

import { expect, it } from "vitest";

import type { GitleaksFileFinding } from "../gitleaks-tmp-sweep/gitleaks.adapter.js";
import { mergeFindings } from "./oss-findings.js";

const found = (excerpt: string, startLine: number): GitleaksFileFinding => ({
  kind: "credential-secret",
  excerpt,
  startLine,
  endLine: startLine,
});

const NO_NAMES = { ok: true, matches: [] } as const;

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
