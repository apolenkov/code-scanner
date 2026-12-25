// Tests for markdown-safe remediation and fix-request finding rendering.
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

const kindCoverageTests = (): void => {
  it("covers every finding kind in order, titles and steps", () => {
    expect(KIND_ORDER.toSorted((a, b) => a.localeCompare(b))).toEqual(
      FINDING_KINDS.toSorted((a, b) => a.localeCompare(b)),
    );
    FINDING_KINDS.forEach((kind) => {
      expect(KIND_TITLES[kind].length).toBeGreaterThan(0);
      expect(KIND_STEPS[kind].length).toBeGreaterThan(0);
    });
    expect(KIND_TITLES["personal-data"]).toBe("Other personal data");
    expect(KIND_TITLES["corporate-sensitive"]).toBe("Sensitive corporate information");
  });

  it("describes the classifier verdict as a model score, never a probability", () => {
    KIND_STEPS["classifier-sensitive"].forEach((step) => {
      expect(step).not.toMatch(new RegExp("probabil", "iu"));
    });
    expect(KIND_STEPS["classifier-sensitive"].join("\n")).toContain("model score");
  });
};

const kindSectionTest = (): void => {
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
    const plan = renderRemediationPlan(findings, "/repo", { reveal: false });
    expect(plan).toContain("(`personal-data`)");
    expect(plan).toContain("(`corporate-sensitive`)");
    expect(plan).toContain("`a.ts:L2`");
    expect(plan).toContain("`b.ts:L7-L9`");
    // The public-contact rule: personal data stays personal data even
    // when the value is already public.
    expect(plan).toContain("public contact");
    expect(plan).not.toContain("probabil");
  });
};

describe("kind tables", () => {
  kindCoverageTests();
  kindSectionTest();
});

const locatorTests = (): void => {
  it("renders file-level, same-line and range span locators", () => {
    const items = findingItemsByPath(
      [
        makeFinding("a.ts"),
        makeFinding("b.ts", { span: { startLine: 4, endLine: 4 } }),
        makeFinding("c.ts", { span: { startLine: 5, endLine: 7 } }),
      ],
      { reveal: false },
    );
    expect(items).toContain("a.ts:file");
    expect(items).toContain("b.ts:L4");
    expect(items).toContain("c.ts:L5-L7");
  });

  it("orders same-path findings by startLine", () => {
    const early = makeFinding("a.ts", { span: { startLine: 2, endLine: 2 } });
    const late = makeFinding("a.ts", { span: { startLine: 9, endLine: 9 } });
    const items = findingItemsByPath([late, early], { reveal: false });
    expect(items.indexOf("L2")).toBeLessThan(items.indexOf("L9"));
  });
};

const groupingTests = (): void => {
  it("lists a fused finding under every path it occupies", () => {
    const fused: Finding = { ...makeFinding("a.ts"), paths: ["a.ts", "b.ts"] };
    const items = findingItemsByPath([fused], { reveal: false });
    expect(items).toContain("#### `a.ts`");
    expect(items).toContain("#### `b.ts`");
  });

  it("injects hostile text as inert literals, not code spans", () => {
    const hostile = makeFinding("a.ts", { excerpt: "x`y\u0007z" });
    const items = findingItemsByPath([hostile], { reveal: false });
    expect(items).not.toContain("`x`y");
  });
};

describe("findingItemsByPath", () => {
  locatorTests();
  groupingTests();
});

describe("Markdown formatting controls", () => {
  it.each(
    ["\u202E", "\u202A", "\u200B", "\u2066", "\u{E0001}"].flatMap((control) => [
      [control, ""],
      [control, "`"],
    ]),
  )("escapes control %j with backtick %j in both artifacts", (control, tick) => {
    const path = `src/${tick}${control}leak.ts`;
    [renderRemediationPlan, renderFixRequest].forEach((render) => {
      const output = render([makeFinding(path)], "/repo", { reveal: false });
      expect(output).not.toContain(control);
      const header = output.split("\n").find((line) => line.startsWith('#### "'));
      expect(JSON.parse(header?.slice(5) ?? "")).toBe(path);
    });
  });
});

describe("Markdown paragraph separators", () => {
  it.each(["", "`"])("escapes U+2029 with backtick %j in both artifacts", (tick) => {
    const path = `src/${tick}a\u2029b.ts`;
    [renderRemediationPlan, renderFixRequest].forEach((render) => {
      const output = render([makeFinding(path)], "/repo", { reveal: false });
      expect(output).not.toContain("\u2029");
      const header = output.split("\n").find((line) => line.startsWith('#### "'));
      expect(JSON.parse(header?.slice(5) ?? "")).toBe(path);
    });
  });
});

const VALUE = "supersecretkey123";
const revealed = (): Finding => makeFinding("a.ts", { excerpt: VALUE }, true);

const revealWidthTest = (): void => {
  it.each([
    [undefined, "su…23 [17]"],
    [2, "su…23 [17]"],
    [1, "s…3 [17]"],
    [0, "… [17]"],
  ] as const)("re-masks a --reveal value at width %s as %j", (edge, expected) => {
    const finding = revealed();
    expect(finding.excerpt).toBe(VALUE);
    const options = { reveal: true, maskEdge: edge };
    [
      renderRemediationPlan([finding], "/repo", options),
      renderFixRequest([finding], "/repo", options),
      findingItemsByPath([finding], options),
    ].forEach((rendered) => {
      expect(rendered).toContain(`\`${expected}\``);
      expect(rendered).not.toContain(VALUE);
      expect(rendered).not.toContain("supersecret");
    });
  });
};

const maskedWidthTest = (): void => {
  it("passes an already masked excerpt through whatever the width", () => {
    // Default mode masked at normalization; the renderers must not mask the
    // mask again, at any width.
    const finding = makeFinding("a.ts", { excerpt: VALUE });
    ([undefined, 0, 1, 2] as const).forEach((edge) => {
      const options = { reveal: false, maskEdge: edge };
      expect(renderRemediationPlan([finding], "/repo", options)).toContain("`su…23 [17]`");
      expect(renderFixRequest([finding], "/repo", options)).toContain("`su…23 [17]`");
    });
  });
};

const widthZeroTest = (): void => {
  it("width 0 leaves no character of the value in either artifact", () => {
    const finding = revealed();
    [
      renderRemediationPlan([finding], "/repo", { reveal: true, maskEdge: 0 }),
      renderFixRequest([finding], "/repo", { reveal: true, maskEdge: 0 }),
    ].forEach((text) => {
      expect(text).toContain("… [17]");
      expect(text).not.toMatch(/\bsu|23 \[/);
    });
  });
};

describe("excerpt mask width in the plan and the fix request", () => {
  revealWidthTest();
  maskedWidthTest();
  widthZeroTest();
});
