// Tests for report-writer HTML embedding, markdown sections and artifacts.
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { renderRemediationPlan } from "../render/remediation.js";
import { stableStringify } from "./deterministic-json.js";
import {
  makeFinding,
  makeSummary,
  PI_DISABLED,
  registerCleanup,
  tempDir,
} from "./report-writer.fixture.js";
import { renderHtml, REPORT_JSON_MARKER, writeReport } from "./report-writer.js";

vi.mock("node:fs/promises", async (importOriginal) =>
  (await import("./report-writer.fs-mock.fixture.js")).mockNodeFsPromises(importOriginal),
);
registerCleanup();

const TEMPLATE = `<script>${REPORT_JSON_MARKER}</script>`;
const MASK_VALUE = "supersecretkey123";

const writeAt = async (maskEdge?: 0 | 1 | 2): Promise<Record<string, string>> => {
  const dir = await tempDir();
  const findings = [
    makeFinding("a.ts", "credential-secret", { line: 1, excerpt: MASK_VALUE, reveal: true }),
  ];
  await writeReport(dir, {
    findings,
    files: [
      {
        path: "a.ts",
        verdict: "flagged",
        findingIds: [findings[0]?.id ?? ""],
      },
    ],
    summary: { ...makeSummary(), reveal: true, excerptMode: "not-stored" },
    htmlTemplate: TEMPLATE,
    target: "/repo",
    pi: PI_DISABLED,
    ...(maskEdge === undefined ? {} : { maskEdge }),
  });
  const read = async (name: string): Promise<string> => readFile(join(dir, name), "utf8");
  return {
    plan: await read("remediation-plan.md"),
    fix: await read("fix-request.md"),
    sarif: await read("findings.sarif"),
    findings: await read("findings.json"),
    summary: await read("summary.json"),
  };
};

describe("stableStringify", () => {
  it("keys are sorted recursively, array order preserved", () => {
    const a = stableStringify({ b: 1, a: { d: [2, 1], c: 0 } });
    expect(a.indexOf('"a"')).toBeLessThan(a.indexOf('"b"'));
    expect(a).toContain("[\n      2,\n      1\n    ]");
  });

  it("two calls on the same input are byte-identical", () => {
    const doc = { findings: [{ b: 2, a: 1 }], schemaVersion: 1 };
    expect(stableStringify(doc)).toBe(stableStringify(doc));
  });

  it("orders keys by UTF-16 code unit, not by the host collation", () => {
    // "ä" (U+00E4) sorts next to "a" under the default en collation but
    // after "z" under sv — byte-stable output must not follow the host
    // locale (spec catalog-report: machine format).
    expect(stableStringify({ "\u00E4": 1, z: 2, a: 3 })).toBe(
      `{\n  "a": 3,\n  "z": 2,\n  "\u00E4": 1\n}\n`,
    );
  });
});

const renderHtmlMarkerTest = (): void => {
  it("marker is replaced with JSON, </script is escaped", () => {
    // reveal=true — otherwise the excerpt is masked and never reaches the HTML.
    const finding = makeFinding("a.ts", "credential-secret", {
      line: 1,
      excerpt: "x</script><script>",
      reveal: true,
    });
    const html = renderHtml({
      findings: [finding],
      files: [],
      summary: makeSummary(),
      htmlTemplate: `<html><script>window.__SCAN_REPORT__=${REPORT_JSON_MARKER};</script></html>`,
      target: "/repo",
      pi: PI_DISABLED,
    });
    expect(html).not.toContain(REPORT_JSON_MARKER);
    expect(html).not.toContain("</script><script>");
    expect(html).toContain(String.raw`\u003c/script`);
  });
};

const renderHtmlEscapeStateTest = (): void => {
  it("a path with <!--<script> cannot open the script-data escape state", () => {
    const path = "a<!--<script>b\u2028.cfg";
    const html = renderHtml({
      findings: [makeFinding(path, "credential-secret", { line: 1, excerpt: "x", reveal: true })],
      files: [],
      summary: makeSummary(),
      htmlTemplate: `<html><script>window.__SCAN_REPORT__=${REPORT_JSON_MARKER};</script></html>`,
      target: "/repo",
      pi: PI_DISABLED,
    });
    const script = html.slice(
      html.indexOf("<script>") + "<script>".length,
      html.lastIndexOf("</script>"),
    );
    expect(script).not.toContain("<");
    const json = script.slice("window.__SCAN_REPORT__=".length, -1);
    const parsed = JSON.parse(json) as { findings: { paths: string[] }[] };
    expect(parsed.findings[0]?.paths[0]).toBe(path);
  });
};

const renderHtmlDollarTest = (): void => {
  it("$-patterns in excerpts are not treated as replace patterns", () => {
    // Regression: String.replace(str, str) interprets $&, $', $`, $N —
    // arbitrary file text must reach the payload verbatim.
    const finding = makeFinding("a.ts", "credential-secret", {
      line: 1,
      excerpt: "cost is $' and $& and $1 done",
      reveal: true,
    });
    const html = renderHtml({
      findings: [finding],
      files: [],
      summary: makeSummary(),
      htmlTemplate: `<html><script>window.__SCAN_REPORT__=${REPORT_JSON_MARKER};</script><div>tail</div></html>`,
      target: "/repo",
      pi: PI_DISABLED,
    });
    expect(html).toContain("cost is $' and $& and $1 done");
    expect(html).toContain("<div>tail</div>");
    expect(html).not.toContain("</script><div>tail</div> and");
    expect(html).not.toContain(REPORT_JSON_MARKER);
  });
};

describe("renderHtml", () => {
  renderHtmlMarkerTest();
  renderHtmlEscapeStateTest();
  renderHtmlDollarTest();
});

const planRevealTest = (): void => {
  it("sections per kind ordered by severity, checkboxes, no plaintext under reveal", () => {
    const findings = [
      makeFinding("a.ts", "person-name", {
        line: 2,
        excerpt: "Иван Петров Сидорович",
        reveal: true,
      }),
      makeFinding("b.ts", "credential-secret", {
        line: 1,
        excerpt: "supersecretkey123",
        reveal: true,
      }),
      makeFinding("c.ts", "internal-domain", {
        line: 5,
        excerpt: "api.northwind.example",
        reveal: true,
      }),
    ];
    const plan = renderRemediationPlan(findings, "/repo", { reveal: true });
    // Section order: credential-secret before person-name.
    expect(plan.indexOf("credential-secret")).toBeLessThan(plan.indexOf("person-name"));
    // No plaintext even with reveal findings.
    expect(plan).not.toContain("supersecretkey123");
    expect(plan).not.toContain("Иван Петров Сидорович");
    expect(plan).not.toContain("api.northwind.example");
    // Checkboxes and id references are present.
    expect(plan).toContain("- [ ] `b.ts:L1`");
    expect(plan).toContain(findings[0]?.id ?? "");
    expect(plan).toContain("Steps:");
  });
};

const planMaskedTest = (): void => {
  it("passes already-masked excerpts through verbatim (no double-mask)", () => {
    // Default mode: the pipeline masked the excerpt already — masking the
    // masked form again would garble "su…23 [17]" into "su…5] [10]".
    const finding = makeFinding("a.ts", "credential-secret", {
      line: 1,
      excerpt: "supersecretkey123",
    });
    expect(finding.excerpt).toBe("su…23 [17]");
    const plan = renderRemediationPlan([finding], "/repo", { reveal: false });
    expect(plan).toContain("su…23 [17]");
    expect(plan).not.toContain("[10]");
  });
};

describe("renderRemediationPlan", () => {
  planRevealTest();
  planMaskedTest();
});

describe("writeReport mask width", () => {
  it.each([
    [undefined, "su…23 [17]"],
    [1, "s…3 [17]"],
    [0, "… [17]"],
  ] as const)(
    "re-masks the three outbound artifacts at width %s and keeps findings.json raw",
    async (maskEdge, expected) => {
      const docs = await writeAt(maskEdge);
      ["plan", "fix", "sarif"].forEach((name) => {
        expect(docs[name], name).toContain(expected);
        expect(docs[name], name).not.toContain(MASK_VALUE);
      });
      expect(docs.findings).toContain(MASK_VALUE);
      // The width is not a summary field: the report format is unchanged.
      expect(docs.summary).not.toMatch(/mask/i);
    },
  );
});

const sixFileFindings = () => [
  {
    ...makeFinding("a.ts", "internal-domain", { line: 1, excerpt: "x.northwind.example" }),
    engines: ["gitleaks"] as const,
    ruleId: "corp-internal-domain" as const,
  },
];

const assertFindingsJson = async (dir: string): Promise<void> => {
  const doc = JSON.parse(await readFile(join(dir, "findings.json"), "utf8")) as {
    schemaVersion: number;
    findings: { engines?: readonly string[]; ruleId?: string }[];
    files: { verdict: string }[];
  };
  expect(doc.schemaVersion).toBe(2);
  expect(doc.findings).toHaveLength(1);
  expect(doc.findings[0]?.engines).toEqual(["gitleaks"]);
  expect(doc.findings[0]?.ruleId).toBe("corp-internal-domain");
  expect(doc.files[0]?.verdict).toBe("flagged");
};

const assertSarif = async (dir: string): Promise<void> => {
  const sarif = JSON.parse(await readFile(join(dir, "findings.sarif"), "utf8")) as {
    version: string;
    runs: {
      tool: { driver: { rules: { id: string }[] } };
      results: {
        ruleId: string;
        message: { text: string };
        properties: {
          engines?: readonly string[];
          detectorRuleId?: string;
        };
      }[];
    }[];
  };
  expect(sarif.version).toBe("2.1.0");
  expect(sarif.runs[0]?.tool.driver.rules).toHaveLength(8);
  expect(sarif.runs[0]?.tool.driver.rules.map((rule) => rule.id)).toEqual(
    expect.arrayContaining(["personal-data", "corporate-sensitive"]),
  );
  expect(sarif.runs[0]?.results[0]?.ruleId).toBe("internal-domain");
  expect(sarif.runs[0]?.results[0]?.properties.engines).toEqual(["gitleaks"]);
  expect(sarif.runs[0]?.results[0]?.properties.detectorRuleId).toBe("corp-internal-domain");
  // Masked excerpt only — the raw planted value must not appear.
  expect(sarif.runs[0]?.results[0]?.message.text).not.toContain("x.northwind.example");
};

const writeSixReport = async (dir: string) => {
  const findings = sixFileFindings();
  const paths = await writeReport(dir, {
    findings,
    files: [
      {
        path: "a.ts",
        verdict: "flagged",
        findingIds: [findings[0]?.id ?? ""],
      },
    ],
    summary: makeSummary(),
    htmlTemplate: TEMPLATE,
    target: "/repo",
    pi: PI_DISABLED,
  });
  return paths;
};

const writesSixFilesTest = (): void => {
  it("writes 6 files: findings/summary/remediation/fix-request/sarif/index", async () => {
    const dir = await tempDir();
    const paths = await writeSixReport(dir);
    expect(
      paths.map((p) => p.split("/").at(-1) ?? "").toSorted((a, b) => a.localeCompare(b)),
    ).toEqual([
      "findings.json",
      "findings.sarif",
      "fix-request.md",
      "index.html",
      "remediation-plan.md",
      "summary.json",
    ]);
    await assertFindingsJson(dir);
    await assertSarif(dir);
  });
};

describe("writeReport", () => {
  writesSixFilesTest();
});

describe("stableStringify non-JSON input", () => {
  it("renders undefined as null instead of the word undefined", () => {
    // JSON.stringify(undefined) returns undefined, which a template literal
    // would print as "undefined" — a document no consumer can parse.
    expect(stableStringify(undefined)).toBe("null\n");
    expect(stableStringify({ a: undefined })).toBe("{}\n");
  });
});
