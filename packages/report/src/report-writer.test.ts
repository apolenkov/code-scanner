import {
  lstat,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import type {
  FileVerdict,
  Finding,
  PiCoverageSummary,
  PiFindingReview,
  PiReportData,
  PiReviewProvenance,
} from "@codescan/core";
import { normalizeFinding } from "@codescan/core";
import { afterEach, describe, expect, it, vi } from "vitest";

import { stableStringify } from "./deterministic-json.js";
import { renderRemediationPlan } from "./remediation.js";
import {
  renderHtml,
  REPORT_JSON_MARKER,
  writeReport,
} from "./report-writer.js";
import type { buildSummary } from "./summary.js";

// writeFile/rename stay real by default — individual atomicity tests arm a
// failing implementation to force a writeReport failure deterministically
// (tmp paths are unpredictable, so a real planted collision cannot be
// staged without intercepting the call).
vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...real,
    writeFile: vi.fn(real.writeFile),
    rename: vi.fn(real.rename),
  };
});

const realWriteFile = (
  await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises")
).writeFile;
const realRename = (
  await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises")
).rename;

/** Complete pi block of a Pi-disabled run: real zero counters (nothing
 * is eligible when the stream is off) and the mandated `null`
 * provenance — never synthesized by the writer, always caller-supplied. */
const PI_DISABLED: PiReportData = {
  piCoverage: {
    mode: "full",
    eligible: 0,
    selected: 0,
    checked: 0,
    notSelected: 0,
    errors: 0,
    technicalSkipped: 0,
    calls: 0,
  },
  piProvenance: null,
};

const makeFinding = (
  path: string,
  kind: Finding["kind"],
  line: number,
  excerpt: string,
  reveal = false,
): Finding =>
  normalizeFinding(
    {
      kind,
      span: { startLine: line, endLine: line },
      excerpt,
      confidence: "high",
      detectorVersion: "t@1",
    },
    { path, detector: "oss", reveal },
  );

const makeSummary = (
  pi: PiReportData = PI_DISABLED,
): ReturnType<typeof buildSummary> => ({
  target: "/repo",
  generatedAt: "2026-09-22T00:00:00Z",
  exitReason: "completed",
  reveal: false,
  excerptMode: "masked",
  configHash: "cfg",
  detectorVersions: [],
  durationMs: 0,
  timings: { totalWallMs: 0, piCallMs: 0 },
  counts: {
    files: 0,
    findings: 0,
    byVerdict: { flagged: 0, clean: 0, error: 0, skipped: 0 },
    byKind: {
      "person-name": 0,
      "internal-domain": 0,
      "credential-secret": 0,
      "confidentiality-marker": 0,
      "agw-entity": 0,
      "classifier-sensitive": 0,
      "personal-data": 0,
      "corporate-sensitive": 0,
    },
    bySeverity: { low: 0, medium: 0, high: 0 },
  },
  coverage: {
    agw: { checked: 0, skipped: 0, errors: 0 },
    pi: { checked: 0, skipped: 0, errors: 0 },
    oss: { checked: 0, skipped: 0, errors: 0 },
    laya: { checked: 0, skipped: 0, errors: 0 },
  },
  usage: { piTokens: { input: 0, output: 0 }, piCalls: 0, piAttempts: 0 },
  diagnostics: [],
  piCoverage: pi.piCoverage,
  piProvenance: pi.piProvenance,
});

const dirs: string[] = [];
const tempDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), "codescan-report-test-"));
  dirs.push(dir);
  return dir;
};

afterEach(async () => {
  vi.mocked(writeFile).mockImplementation(realWriteFile);
  vi.mocked(rename).mockImplementation(realRename);
  await Promise.all(
    dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })),
  );
});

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

describe("renderHtml", () => {
  it("marker is replaced with JSON, </script is escaped", () => {
    // reveal=true — otherwise the excerpt is masked and never reaches the HTML.
    const finding = makeFinding(
      "a.ts",
      "credential-secret",
      1,
      "x</script><script>",
      true,
    );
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

  it("a path with <!--<script> cannot open the script-data escape state", () => {
    const path = "a<!--<script>b\u2028.cfg";
    const html = renderHtml({
      findings: [makeFinding(path, "credential-secret", 1, "x", true)],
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

  it("$-patterns in excerpts are not treated as replace patterns", () => {
    // Regression: String.replace(str, str) interprets $&, $', $`, $N —
    // arbitrary file text must reach the payload verbatim.
    const finding = makeFinding(
      "a.ts",
      "credential-secret",
      1,
      "cost is $' and $& and $1 done",
      true,
    );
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
});

describe("renderRemediationPlan", () => {
  it("sections per kind ordered by severity, checkboxes, no plaintext under reveal", () => {
    const findings = [
      makeFinding("a.ts", "person-name", 2, "Иван Петров Сидорович", true),
      makeFinding("b.ts", "credential-secret", 1, "supersecretkey123", true),
      makeFinding("c.ts", "internal-domain", 5, "api.northwind.example", true),
    ];
    const plan = renderRemediationPlan(findings, "/repo", true);
    // Section order: credential-secret before person-name.
    expect(plan.indexOf("credential-secret")).toBeLessThan(
      plan.indexOf("person-name"),
    );
    // No plaintext even with reveal findings.
    expect(plan).not.toContain("supersecretkey123");
    expect(plan).not.toContain("Иван Петров Сидорович");
    expect(plan).not.toContain("api.northwind.example");
    // Checkboxes and id references are present.
    expect(plan).toContain("- [ ] `b.ts:L1`");
    expect(plan).toContain(findings[0]?.id ?? "");
    expect(plan).toContain("Steps:");
  });

  it("passes already-masked excerpts through verbatim (no double-mask)", () => {
    // Default mode: the pipeline masked the excerpt already — masking the
    // masked form again would garble "su…23 [17]" into "su…5] [10]".
    const finding = makeFinding(
      "a.ts",
      "credential-secret",
      1,
      "supersecretkey123",
    );
    expect(finding.excerpt).toBe("su…23 [17]");
    const plan = renderRemediationPlan([finding], "/repo", false);
    expect(plan).toContain("su…23 [17]");
    expect(plan).not.toContain("[10]");
  });
});

describe("writeReport mask width", () => {
  const VALUE = "supersecretkey123";

  const writeAt = async (
    maskEdge?: 0 | 1 | 2,
  ): Promise<Record<string, string>> => {
    const dir = await tempDir();
    const findings = [makeFinding("a.ts", "credential-secret", 1, VALUE, true)];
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
      htmlTemplate: `<script>${REPORT_JSON_MARKER}</script>`,
      target: "/repo",
      pi: PI_DISABLED,
      ...(maskEdge === undefined ? {} : { maskEdge }),
    });
    const read = async (name: string): Promise<string> =>
      readFile(join(dir, name), "utf8");
    return {
      plan: await read("remediation-plan.md"),
      fix: await read("fix-request.md"),
      sarif: await read("findings.sarif"),
      findings: await read("findings.json"),
      summary: await read("summary.json"),
    };
  };

  it.each([
    [undefined, "su…23 [17]"],
    [1, "s…3 [17]"],
    [0, "… [17]"],
  ] as const)(
    "re-masks the three outbound artifacts at width %s and keeps findings.json raw",
    async (maskEdge, expected) => {
      const docs = await writeAt(maskEdge);
      for (const name of ["plan", "fix", "sarif"]) {
        expect(docs[name], name).toContain(expected);
        expect(docs[name], name).not.toContain(VALUE);
      }
      expect(docs.findings).toContain(VALUE);
      // The width is not a summary field: the report format is unchanged.
      expect(docs.summary).not.toMatch(/mask/i);
    },
  );
});

describe("writeReport", () => {
  it("writes 6 files: findings/summary/remediation/fix-request/sarif/index", async () => {
    const dir = await tempDir();
    const findings = [
      {
        ...makeFinding("a.ts", "internal-domain", 1, "x.northwind.example"),
        engines: ["gitleaks"] as const,
        ruleId: "corp-internal-domain" as const,
      },
    ];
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
      htmlTemplate: `<script>${REPORT_JSON_MARKER}</script>`,
      target: "/repo",
      pi: PI_DISABLED,
    });
    expect(
      paths
        .map((p) => p.split("/").pop() ?? "")
        .sort((a, b) => a.localeCompare(b)),
    ).toEqual([
      "findings.json",
      "findings.sarif",
      "fix-request.md",
      "index.html",
      "remediation-plan.md",
      "summary.json",
    ]);
    const doc = JSON.parse(
      await readFile(join(dir, "findings.json"), "utf8"),
    ) as {
      schemaVersion: number;
      findings: { engines?: readonly string[]; ruleId?: string }[];
      files: { verdict: string }[];
    };
    expect(doc.schemaVersion).toBe(2);
    expect(doc.findings).toHaveLength(1);
    expect(doc.findings[0]?.engines).toEqual(["gitleaks"]);
    expect(doc.findings[0]?.ruleId).toBe("corp-internal-domain");
    expect(doc.files[0]?.verdict).toBe("flagged");
    const sarif = JSON.parse(
      await readFile(join(dir, "findings.sarif"), "utf8"),
    ) as {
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
    expect(sarif.runs[0]?.results[0]?.properties.detectorRuleId).toBe(
      "corp-internal-domain",
    );
    // Masked excerpt only — the raw planted value must not appear.
    expect(sarif.runs[0]?.results[0]?.message.text).not.toContain(
      "x.northwind.example",
    );
  });
});

describe("findings.json schema v2", () => {
  const piCoverage: PiCoverageSummary = {
    mode: "triage",
    threshold: 0.3,
    eligible: 4,
    selected: 3,
    checked: 1,
    notSelected: 1,
    errors: 1,
    technicalSkipped: 1,
    calls: 1,
  };
  const piProvenance: PiReviewProvenance = {
    providerId: "relay",
    modelId: "pi-model",
    modelRevision: "unknown",
    routeFingerprint: "route-9f4e",
    detectorVersion: "pi@1",
    contractVersion: "pi-review-v1",
  };
  const embeddedJson = (html: string): Record<string, unknown> => {
    const open = "<script>";
    const close = "</script>";
    return JSON.parse(
      html.slice(html.indexOf(open) + open.length, html.indexOf(close)),
    ) as Record<string, unknown>;
  };

  it("retains piCoverage, piProvenance, per-file pi state and piReviews verbatim", async () => {
    const dir = await tempDir();
    const base = makeFinding("a.ts", "credential-secret", 1, "x");
    const review: PiFindingReview = {
      sourceId: "pi-0",
      findingId: base.id,
      sourceDetector: "oss",
      verdict: "confirm",
      reason: "supported",
      span: { startLine: 1, endLine: 1 },
      provenance: {
        providerId: "relay",
        modelId: "pi-model",
        modelRevision: "unknown",
        routeFingerprint: "unknown",
        detectorVersion: "pi@1",
        contractVersion: "pi-review-v1",
      },
    };
    const finding: Finding = { ...base, piReviews: [review] };
    const files: readonly FileVerdict[] = [
      {
        path: "a.ts",
        verdict: "flagged",
        findingIds: [base.id],
        piStatus: "checked",
        piReason: "agw-oss-finding",
      },
      {
        path: "b.ts",
        verdict: "clean",
        findingIds: [],
        piStatus: "not-selected",
        piReason: "pi-not-selected",
      },
      {
        path: "c.ts",
        verdict: "clean",
        findingIds: [],
        piStatus: "technical-skip",
        piReason: "pi-file-cap",
      },
      {
        path: "d.ts",
        verdict: "error",
        code: "pi-timeout",
        findingIds: [],
        piStatus: "error",
        piReason: "pi-error",
      },
    ];

    await writeReport(dir, {
      findings: [finding],
      files,
      summary: makeSummary({ piCoverage, piProvenance }),
      htmlTemplate: `<script>${REPORT_JSON_MARKER}</script>`,
      target: "/repo",
      pi: { piCoverage, piProvenance },
    });

    const doc = JSON.parse(
      await readFile(join(dir, "findings.json"), "utf8"),
    ) as {
      schemaVersion: number;
      findings: { piReviews?: readonly PiFindingReview[] }[];
      files: { piStatus?: string; piReason?: string }[];
      piCoverage?: PiCoverageSummary;
      piProvenance?: PiReviewProvenance | null;
    };
    expect(doc.schemaVersion).toBe(2);
    expect(doc.piCoverage).toEqual(piCoverage);
    expect(doc).not.toHaveProperty("layaAssessments");
    // Enabled-but-unattested Pi keeps the literal "unknown" revision —
    // the writer must not coerce it to null or invent a value.
    expect(doc.piProvenance).toEqual(piProvenance);
    expect(doc.piProvenance?.modelRevision).toBe("unknown");
    expect(doc.findings[0]?.piReviews).toEqual([review]);
    // Per-path Pi state survives verbatim — not-selected, technical-skip
    // and error are completed/terminal states, never implied "checked".
    expect(doc.files.map((f) => [f.piStatus, f.piReason])).toEqual([
      ["checked", "agw-oss-finding"],
      ["not-selected", "pi-not-selected"],
      ["technical-skip", "pi-file-cap"],
      ["error", "pi-error"],
    ]);

    const summary = JSON.parse(
      await readFile(join(dir, "summary.json"), "utf8"),
    ) as {
      piCoverage: PiCoverageSummary;
      piProvenance: PiReviewProvenance | null;
    };
    expect(summary.piCoverage).toEqual(piCoverage);
    expect(summary.piProvenance).toEqual(piProvenance);

    // The embedded viewer payload carries the same v2 fields.
    const embedded = embeddedJson(
      await readFile(join(dir, "index.html"), "utf8"),
    );
    expect(embedded.schemaVersion).toBe(2);
    expect(embedded.piCoverage).toEqual(piCoverage);
    expect(embedded).not.toHaveProperty("layaAssessments");
    expect(embedded.piProvenance).toEqual(piProvenance);
    expect(embedded).toMatchObject({
      summary: { piCoverage, piProvenance },
    });
  });

  it("keeps an explicit null piProvenance for a Pi-disabled run", async () => {
    const dir = await tempDir();
    await writeReport(dir, {
      findings: [],
      files: [],
      summary: makeSummary(),
      htmlTemplate: `<script>${REPORT_JSON_MARKER}</script>`,
      target: "/repo",
      pi: PI_DISABLED,
    });

    const doc = JSON.parse(
      await readFile(join(dir, "findings.json"), "utf8"),
    ) as Record<string, unknown>;
    // Present and null — not omitted: provenance is a required v2 field
    // whose only legal absence marker is the Pi-disabled null.
    expect(Object.hasOwn(doc, "piProvenance")).toBe(true);
    expect(doc.piProvenance).toBeNull();
    expect(doc.piCoverage).toEqual(PI_DISABLED.piCoverage);
    expect(doc).not.toHaveProperty("layaAssessments");

    const embedded = embeddedJson(
      await readFile(join(dir, "index.html"), "utf8"),
    );
    expect(Object.hasOwn(embedded, "piProvenance")).toBe(true);
    expect(embedded.piProvenance).toBeNull();

    const sarif = JSON.parse(
      await readFile(join(dir, "findings.sarif"), "utf8"),
    ) as {
      runs: { properties?: { piProvenance?: unknown } }[];
    };
    expect(sarif.runs[0]?.properties?.piProvenance).toBeNull();
  });
});

describe("writeReport atomicity", () => {
  const payload = (target: string): Parameters<typeof writeReport>[1] => ({
    findings: [],
    files: [],
    summary: { ...makeSummary(), target },
    htmlTemplate: `<script>${REPORT_JSON_MARKER}</script>`,
    target,
    pi: PI_DISABLED,
  });

  it("rejects summary Pi metadata that diverges from the report block before creating the output dir", async () => {
    const root = await tempDir();
    const coverageDir = join(root, "coverage-report");
    const provenanceDir = join(root, "provenance-report");
    const valid = payload("/repo");
    const mismatchedCoverage: typeof valid = {
      ...valid,
      summary: {
        ...valid.summary,
        piCoverage: {
          ...valid.summary.piCoverage,
          eligible: valid.summary.piCoverage.eligible + 1,
        },
      },
    };
    const mismatchedProvenance: typeof valid = {
      ...valid,
      summary: {
        ...valid.summary,
        piProvenance: {
          providerId: "relay",
          modelId: "pi-model",
          modelRevision: "unknown",
          routeFingerprint: "unknown",
          detectorVersion: "pi@1",
          contractVersion: "pi-review-v1",
        },
      },
    };

    expect(() => renderHtml(mismatchedCoverage)).toThrow(
      "summary Pi metadata must match report Pi data",
    );
    for (const [dir, input] of [
      [coverageDir, mismatchedCoverage],
      [provenanceDir, mismatchedProvenance],
    ] as const) {
      await expect(writeReport(dir, input)).rejects.toThrow(
        "summary Pi metadata must match report Pi data",
      );
      await expect(stat(dir)).rejects.toMatchObject({ code: "ENOENT" });
    }
  });

  it("writes every doc 0600 inside a 0700 dir and leaves no tmp files", async () => {
    const dir = await tempDir();
    const paths = await writeReport(dir, payload("/repo"));

    expect((await stat(dir)).mode & 0o777).toBe(0o700);
    for (const path of paths) {
      expect((await stat(path)).mode & 0o777).toBe(0o600);
    }
    expect(
      (await readdir(dir)).filter((name) => name.endsWith(".tmp")),
    ).toEqual([]);
  });

  const snapshot = async (dir: string): Promise<Map<string, string>> =>
    new Map(
      await Promise.all(
        (await readdir(dir))
          .sort()
          .map(
            async (name) =>
              [name, await readFile(join(dir, name), "utf8")] as const,
          ),
      ),
    );

  const tmpNames = async (dir: string): Promise<string[]> =>
    (await readdir(dir)).filter((name) => name.endsWith(".tmp")).sort();

  it("a planted symlink at a predictable tmp name is never followed or published", async () => {
    const root = await tempDir();
    const dir = join(root, "report");
    const outside = join(root, "outside.txt");
    await writeReport(dir, payload("/repo-old"));
    await writeFile(outside, "SENTINEL");

    // The C5 review reproducer: a symlink pre-created where the old
    // predictable tmp name would land. An exclusive, unpredictable tmp
    // create must not touch it — the write succeeds and the link stays
    // inert instead of overwriting its target and being renamed onto
    // the artifact.
    const planted = join(dir, `findings.json.${process.pid}.tmp`);
    await symlink(outside, planted, "file");

    await writeReport(dir, payload("/repo-new"));

    expect(await readFile(outside, "utf8")).toBe("SENTINEL");
    // The plant is foreign — left alone, still a link to the sentinel.
    expect((await lstat(planted)).isSymbolicLink()).toBe(true);
    expect(await readFile(planted, "utf8")).toBe("SENTINEL");
    // The published artifact is a real file, not the renamed symlink.
    const published = join(dir, "findings.json");
    expect((await lstat(published)).isSymbolicLink()).toBe(false);
    const summary = JSON.parse(
      await readFile(join(dir, "summary.json"), "utf8"),
    ) as { target: string };
    expect(summary.target).toBe("/repo-new");
  });

  it("a failed tmp create keeps the previous report and foreign tmp files byte-for-byte", async () => {
    const root = await tempDir();
    const dir = join(root, "report");
    await writeReport(dir, payload("/repo-old"));
    const before = await snapshot(dir);

    // Foreign lookalikes at the old predictable names — a regular file
    // and a symlink out of the report dir. A failed write may only
    // unlink a tmp file this call created; these are not ours.
    const foreignFile = join(dir, `summary.json.${process.pid}.tmp`);
    await writeFile(foreignFile, "FOREIGN-BYTES");
    const outside = join(root, "outside.txt");
    await writeFile(outside, "OUT");
    const foreignLink = join(dir, `findings.json.${process.pid}.tmp`);
    await symlink(outside, foreignLink, "file");

    // Exclusive create fails (EEXIST) for every tmp path — the write
    // dies before rename, so prior artifacts must be untouched.
    vi.mocked(writeFile).mockImplementation(async (path, ...rest) => {
      if (typeof path === "string" && path.endsWith(".tmp")) {
        const error = new Error(
          "tmp name already taken",
        ) as NodeJS.ErrnoException;
        error.code = "EEXIST";
        throw error;
      }
      return realWriteFile(path, ...rest);
    });
    await expect(writeReport(dir, payload("/repo-new"))).rejects.toThrow(
      "tmp name already taken",
    );

    for (const [name, content] of before) {
      expect(await readFile(join(dir, name), "utf8")).toBe(content);
    }
    expect(await readFile(foreignFile, "utf8")).toBe("FOREIGN-BYTES");
    expect((await lstat(foreignLink)).isSymbolicLink()).toBe(true);
    expect(await readFile(foreignLink, "utf8")).toBe("OUT");
    // Promise.all rejects on the first failure — sibling writeDocs may
    // still be in flight; keep the mock armed and wait for them to
    // settle, then only the planted names may remain.
    await expect
      .poll(() => tmpNames(dir))
      .toEqual([
        `findings.json.${process.pid}.tmp`,
        `summary.json.${process.pid}.tmp`,
      ]);
  });

  it("a failed rename unlinks only the tmp file this call created", async () => {
    const dir = await tempDir();
    await writeReport(dir, payload("/repo-old"));
    const before = await snapshot(dir);

    const foreign = `index.html.${process.pid}.tmp`;
    await writeFile(join(dir, foreign), "NOT-OURS");

    vi.mocked(rename).mockImplementation(async (oldPath, newPath) => {
      if (typeof oldPath === "string" && oldPath.endsWith(".tmp")) {
        throw new Error("rename blocked");
      }
      return realRename(oldPath, newPath);
    });
    await expect(writeReport(dir, payload("/repo-new"))).rejects.toThrow(
      "rename blocked",
    );

    // Sibling writeDocs can still be in flight after the rejection —
    // the mock stays armed (afterEach restores it) so no late rename
    // slips through while their cleanup settles.
    await expect.poll(() => tmpNames(dir)).toEqual([foreign]);
    for (const [name, content] of before) {
      expect(await readFile(join(dir, name), "utf8")).toBe(content);
    }
    expect(await readFile(join(dir, foreign), "utf8")).toBe("NOT-OURS");
  });

  it("two concurrent writeReport calls to the same directory do not collide", async () => {
    const dir = await tempDir();
    // Stall every tmp write so both calls' creates are genuinely in
    // flight together — pid-keyed names would share a single path.
    vi.mocked(writeFile).mockImplementation(async (path, ...rest) => {
      if (typeof path === "string" && path.endsWith(".tmp")) {
        await delay(25);
      }
      return realWriteFile(path, ...rest);
    });
    const first = payload("/repo-a");
    const second = payload("/repo-b");

    await Promise.all([writeReport(dir, first), writeReport(dir, second)]);

    // Per-file atomicity: each artifact ends as one coherent document,
    // never a torn mix of the two writes, and no tmp file is stranded.
    const summary = await readFile(join(dir, "summary.json"), "utf8");
    expect([
      stableStringify(first.summary),
      stableStringify(second.summary),
    ]).toContain(summary);
    const published = (await readdir(dir)).sort();
    expect(published).toEqual(
      [
        "findings.json",
        "findings.sarif",
        "fix-request.md",
        "index.html",
        "remediation-plan.md",
        "summary.json",
      ].sort(),
    );
  });
});

describe("stableStringify non-JSON input", () => {
  it("renders undefined as null instead of the word undefined", () => {
    // JSON.stringify(undefined) returns undefined, which a template literal
    // would print as "undefined" — a document no consumer can parse.
    expect(stableStringify(undefined)).toBe("null\n");
    expect(stableStringify({ a: undefined })).toBe("{}\n");
  });
});
