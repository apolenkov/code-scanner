import type { Finding, RawFindingInput } from "@codescan/core";
import { FINDING_KINDS, normalizeFinding } from "@codescan/core";
import { describe, expect, it } from "vitest";

import { renderFixRequest } from "./fix-request.js";
import {
  findingItemsByPath,
  KIND_ORDER,
  KIND_STEPS,
  KIND_TITLES,
  mdInline,
  renderRemediationPlan,
} from "./remediation.js";

const makeFinding = (
  path: string,
  raw: Partial<RawFindingInput> = {},
  reveal = false,
): Finding =>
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

describe("mdInline", () => {
  it("keeps safe text in a code span", () => {
    expect(mdInline("src/app.ts:42")).toBe("`src/app.ts:42`");
  });

  it("drops markup-activating characters into an inert literal", () => {
    const rendered = mdInline("a`b.ts:1\nDROP TABLE");
    expect(rendered).not.toContain("`a`b");
    expect(rendered.startsWith('"')).toBe(true);
    expect(rendered.endsWith('"')).toBe(true);
    expect(rendered).not.toContain("\n");
  });
});

describe("kind tables", () => {
  it("covers every finding kind in order, titles and steps", () => {
    expect([...KIND_ORDER].sort()).toEqual([...FINDING_KINDS].sort());
    for (const kind of FINDING_KINDS) {
      expect(KIND_TITLES[kind].length).toBeGreaterThan(0);
      expect(KIND_STEPS[kind].length).toBeGreaterThan(0);
    }
    expect(KIND_TITLES["personal-data"]).toBe("Other personal data");
    expect(KIND_TITLES["corporate-sensitive"]).toBe(
      "Sensitive corporate information",
    );
  });

  it("describes the classifier verdict as a model score, never a probability", () => {
    for (const step of KIND_STEPS["classifier-sensitive"]) {
      expect(step).not.toMatch(/probabil/i);
    }
    expect(KIND_STEPS["classifier-sensitive"].join("\n")).toContain(
      "model score",
    );
  });

  it("renders personal-data and corporate-sensitive findings as titled sections", () => {
    const findings = [
      makeFinding("a.ts", {
        kind: "personal-data",
        span: { startLine: 2, endLine: 2 },
        excerpt: "+7 999 12-34",
      }),
      makeFinding("b.ts", {
        kind: "corporate-sensitive",
        span: { startLine: 7, endLine: 9 },
        excerpt: "internal pricing",
      }),
    ];
    const plan = renderRemediationPlan(findings, "/repo", false);
    expect(plan).toContain("(`personal-data`)");
    expect(plan).toContain("(`corporate-sensitive`)");
    expect(plan).toContain("`a.ts:L2`");
    expect(plan).toContain("`b.ts:L7-L9`");
    // The public-contact rule: personal data stays personal data even
    // when the value is already public.
    expect(plan).toContain("public contact");
    expect(plan).not.toContain("probabil");
  });
});

describe("findingItemsByPath", () => {
  it("renders file-level, same-line and range span locators", () => {
    const items = findingItemsByPath(
      [
        makeFinding("a.ts"),
        makeFinding("b.ts", { span: { startLine: 4, endLine: 4 } }),
        makeFinding("c.ts", { span: { startLine: 5, endLine: 7 } }),
      ],
      false,
    );
    expect(items).toContain("a.ts:file");
    expect(items).toContain("b.ts:L4");
    expect(items).toContain("c.ts:L5-L7");
  });

  it("orders same-path findings by startLine", () => {
    const early = makeFinding("a.ts", { span: { startLine: 2, endLine: 2 } });
    const late = makeFinding("a.ts", { span: { startLine: 9, endLine: 9 } });
    const items = findingItemsByPath([late, early], false);
    expect(items.indexOf("L2")).toBeLessThan(items.indexOf("L9"));
  });

  it("lists a fused finding under every path it occupies", () => {
    const fused: Finding = { ...makeFinding("a.ts"), paths: ["a.ts", "b.ts"] };
    const items = findingItemsByPath([fused], false);
    expect(items).toContain("#### `a.ts`");
    expect(items).toContain("#### `b.ts`");
  });

  it("injects hostile text as inert literals, not code spans", () => {
    const hostile = makeFinding("a.ts", { excerpt: "x`y\u0007z" });
    const items = findingItemsByPath([hostile], false);
    expect(items).not.toContain("`x`y");
  });
});

describe("Markdown formatting controls", () => {
  it.each(
    ["\u202E", "\u202A", "\u200B", "\u2066", "\u{E0001}"].flatMap((control) => [
      [control, ""],
      [control, "`"],
    ]),
  )(
    "escapes control %j with backtick %j in both artifacts",
    (control, tick) => {
      const path = `src/${tick}${control}leak.ts`;
      for (const render of [renderRemediationPlan, renderFixRequest]) {
        const output = render([makeFinding(path)], "/repo", false);
        expect(output).not.toContain(control);
        const header = output
          .split("\n")
          .find((line) => line.startsWith('#### "'));
        expect(JSON.parse(header?.slice(5) ?? "")).toBe(path);
      }
    },
  );
});

describe("Markdown paragraph separators", () => {
  it.each(["", "`"])(
    "escapes U+2029 with backtick %j in both artifacts",
    (tick) => {
      const path = `src/${tick}a\u2029b.ts`;
      for (const render of [renderRemediationPlan, renderFixRequest]) {
        const output = render([makeFinding(path)], "/repo", false);
        expect(output).not.toContain("\u2029");
        const header = output
          .split("\n")
          .find((line) => line.startsWith('#### "'));
        expect(JSON.parse(header?.slice(5) ?? "")).toBe(path);
      }
    },
  );
});

describe("excerpt mask width in the plan and the fix request", () => {
  const VALUE = "supersecretkey123";
  const revealed = () => makeFinding("a.ts", { excerpt: VALUE }, true);

  it.each([
    [undefined, "su…23 [17]"],
    [2, "su…23 [17]"],
    [1, "s…3 [17]"],
    [0, "… [17]"],
  ] as const)(
    "re-masks a --reveal value at width %s as %j",
    (edge, expected) => {
      const finding = revealed();
      expect(finding.excerpt).toBe(VALUE);
      for (const rendered of [
        renderRemediationPlan([finding], "/repo", true, edge),
        renderFixRequest([finding], "/repo", true, edge),
        findingItemsByPath([finding], true, edge),
      ]) {
        expect(rendered).toContain(`\`${expected}\``);
        expect(rendered).not.toContain(VALUE);
        expect(rendered).not.toContain("supersecret");
      }
    },
  );

  it("passes an already masked excerpt through whatever the width", () => {
    // Default mode masked at normalization; the renderers must not mask the
    // mask again, at any width.
    const finding = makeFinding("a.ts", { excerpt: VALUE });
    for (const edge of [undefined, 0, 1, 2] as const) {
      expect(renderRemediationPlan([finding], "/repo", false, edge)).toContain(
        "`su…23 [17]`",
      );
      expect(renderFixRequest([finding], "/repo", false, edge)).toContain(
        "`su…23 [17]`",
      );
    }
  });

  it("width 0 leaves no character of the value in either artifact", () => {
    const finding = revealed();
    for (const text of [
      renderRemediationPlan([finding], "/repo", true, 0),
      renderFixRequest([finding], "/repo", true, 0),
    ]) {
      expect(text).toContain("… [17]");
      expect(text).not.toMatch(/\bsu|23 \[/);
    }
  });
});
