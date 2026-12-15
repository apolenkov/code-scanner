import { describe, expect, it } from "vitest";

import { fuseFindings } from "../../fusion.service.js";
import { finding } from "./fusion-findings.fixture.js";

describe("fuseFindings output ordering", () => {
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
    expect(fuseFindings([spanned, spanless]).map((f) => f.id)).toEqual(["z", "s"]);
    expect(fuseFindings([spanless, spanned]).map((f) => f.id)).toEqual(["z", "s"]);
  });
});
