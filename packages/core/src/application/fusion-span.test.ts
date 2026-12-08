import { expect, it } from "vitest";

import { fuseFindings, normalizeFinding } from "./fusion.service.js";

it("retains both outer bounds for nested ranges in either input order", () => {
  const context = {
    path: "example.md",
    detector: "oss",
    reveal: false,
  } as const;
  const makeFinding = (startLine: number, endLine: number) =>
    normalizeFinding(
      {
        kind: "confidentiality-marker",
        excerpt: "training example",
        confidence: "low",
        detectorVersion: "1",
        span: { startLine, endLine },
      },
      context,
    );
  const outer = makeFinding(2, 20);
  const inner = makeFinding(5, 7);
  for (const members of [
    [outer, inner],
    [inner, outer],
  ]) {
    expect(fuseFindings(members).map((item) => item.span)).toEqual([
      outer.span,
    ]);
  }
});
