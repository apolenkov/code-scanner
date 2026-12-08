// Kept out of the `fusion*.test.ts` glob of the mutation run, which repeats its
// suites for every mutant.

import { expect, it } from "vitest";

import { fuseFindings, normalizeFinding } from "./fusion.service.js";

// Copying the group on every finding takes over 20 s for this list; appending
// to it takes well under a second. The bound leaves a wide margin for CI.
const FINDINGS = 150_000;
const LIMIT_MS = 8000;

it("fuses a very long list of one file and kind in seconds", () => {
  const base = normalizeFinding(
    {
      kind: "confidentiality-marker",
      excerpt: "training example",
      confidence: "low",
      detectorVersion: "1",
      span: { startLine: 1, endLine: 2 },
    },
    { path: "example.md", detector: "oss", reveal: false },
  );
  const members = Array.from({ length: FINDINGS }, (_, index) => ({
    ...base,
    id: `finding-${String(index)}`,
    span: { startLine: index + 1, endLine: index + 2 },
  }));

  const started = performance.now();
  const merged = fuseFindings(members);

  expect(performance.now() - started).toBeLessThan(LIMIT_MS);
  expect(merged.map((finding) => finding.span)).toEqual([
    { startLine: 1, endLine: FINDINGS + 1 },
  ]);
});
