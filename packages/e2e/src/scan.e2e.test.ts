// Golden e2e: real git corpus (build-corpus.ts) → real runScan with real
// discovery/file-source adapters + fake regex detectors (e2e-harness.ts)
// → real report writer. Asserts the planted bookmarks, skip reasons,
// determinism and the reveal masking contract against checked-in goldens.

import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { FileVerdict, Finding } from "@codescan/core";
import AjvModule from "ajv-draft-04";
import { afterAll, describe, expect, it } from "vitest";

import { buildCorpus } from "./build-corpus.js";
import { type CorpusScanRun, runCorpusScan, writeScanReport } from "./e2e-harness.js";
import { removeTempDir } from "./temp-dir.js";

/* ── Planted values — duplicated from build-corpus.ts on purpose: the
 * assertions are the independent spec; a corpus edit that drops or renames
 * a bookmark fails here instead of silently shifting the golden. ── */

/** Mirrors AGW_CHUNK_CHARS — the AGW submit limit in UTF-16 units. */
const CHUNK_CHARS = 10_000;

const PLANTED_TOKEN = "e2e_secret_plantedtokenvalue001fixtureaa";
const BINARY_TOKEN = "e2e_secret_b1naryneverread00000000000001";
const OVERSIZED_TOKEN = "e2e_secret_overs1zedneverread0000000001";
const UNTRACKED_TOKEN = "e2e_secret_untrackedneverlisted0000001";
const PLANTED_DOMAIN = "intranet.northwind.example";
const PLANTED_MARKER = "Коммерческая тайна";
const PLANTED_FULL_NAME = "Иванов Иван Иванович";
const PLANTED_INITIALS = "Петров П. П.";
const BOUNDARY_NAME = "Кузнецов Дмитрий Сергеевич";
const CP1251_NAME = "Сидорова Анна Петровна";

/** Every planted string that must stay out of masked artifacts. */
const ALL_PLANTED_VALUES = [
  PLANTED_TOKEN,
  BINARY_TOKEN,
  OVERSIZED_TOKEN,
  UNTRACKED_TOKEN,
  PLANTED_DOMAIN,
  PLANTED_MARKER,
  PLANTED_FULL_NAME,
  PLANTED_INITIALS,
  BOUNDARY_NAME,
  CP1251_NAME,
] as const;

const REPORT_FILES = [
  "findings.json",
  "summary.json",
  "remediation-plan.md",
  "fix-request.md",
  "findings.sarif",
  "index.html",
] as const;

const TRACKED_PATHS = [
  "AGENTS.md",
  "assets/logo.bin",
  "data/chunk-names.txt",
  "docs/confidential.txt",
  "docs/employees-alias.txt",
  "docs/employees.txt",
  "legacy/notes.txt",
  "logs/large.log",
  "src/clean.ts",
  "src/internal-config.ts",
  "src/leaked-token.ts",
  "vendor/legacy-sub",
] as const;

const GOLDEN_FINDINGS = fileURLToPath(new URL("./golden/findings.json", import.meta.url));

/* Official OASIS SARIF 2.1.0 JSON Schema, errata 01 OS (draft-04), vendored
 * byte-exact so the check never touches the network.
 *   source: https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json
 *   sha256: c3b4bb2d6093897483348925aaa73af03b3e3f4bd4ca38cef26dcb4212a2682e
 */
const SARIF_SCHEMA_PATH = fileURLToPath(
  new URL("../fixtures/sarif-schema-2-1-0.json", import.meta.url),
);

// Direct devDependency of this package — no borrowing a validator through a
// sibling toolchain's private deps. The official schema is draft-04, so the
// ajv-draft-04 is the draft-04 dialect build of ajv 8 (strict mode off: the
// vendored OASIS schema carries vocabulary ajv 8 would reject in strict mode).
// ajv-draft-04 is CJS with `exports.default`; NodeNext types the default
// import as the module namespace, so unwrap the class explicitly.
const Ajv = AjvModule as unknown as typeof AjvModule.default;

// A fresh instance per compile: ajv 8 rejects re-adding the schema $id.
const sarifSchemaValidator = {
  compile: (schema: object) => new Ajv({ allErrors: true, strict: false }).compile(schema),
};

const readArtifact = (dir: string, name: string): Promise<string> =>
  readFile(join(dir, name), "utf8");

const verdictAt = (files: readonly FileVerdict[], path: string): FileVerdict | undefined =>
  files.find((file) => file.path === path);

const findingsAt = (findings: readonly Finding[], path: string): readonly Finding[] =>
  findings.filter((finding) => finding.paths.includes(path));

const kindsAt = (findings: readonly Finding[], path: string): readonly Finding["kind"][] =>
  findingsAt(findings, path).map((finding) => finding.kind);

const createReportDirs = async (): Promise<{
  readonly outA: string;
  readonly outB: string;
  readonly outReveal: string;
  readonly outZero: string;
  readonly outRevealZero: string;
}> => ({
  outA: await mkdtemp(join(tmpdir(), "codescan-e2e-out-a-")),
  outB: await mkdtemp(join(tmpdir(), "codescan-e2e-out-b-")),
  outReveal: await mkdtemp(join(tmpdir(), "codescan-e2e-out-reveal-")),
  outZero: await mkdtemp(join(tmpdir(), "codescan-e2e-out-zero-")),
  outRevealZero: await mkdtemp(join(tmpdir(), "codescan-e2e-out-reveal-zero-")),
});

const runAllScans = async (corpusDir: string) => ({
  maskedRun: await runCorpusScan(corpusDir, false),
  maskedRunB: await runCorpusScan(corpusDir, false),
  revealRun: await runCorpusScan(corpusDir, true),
  maskedRunZero: await runCorpusScan(corpusDir, false, 0),
  revealRunZero: await runCorpusScan(corpusDir, true, 0),
});

interface ReportDirs {
  readonly outA: string;
  readonly outB: string;
  readonly outReveal: string;
  readonly outZero: string;
  readonly outRevealZero: string;
}

interface ScanRuns {
  readonly maskedRun: CorpusScanRun;
  readonly maskedRunB: CorpusScanRun;
  readonly revealRun: CorpusScanRun;
  readonly maskedRunZero: CorpusScanRun;
  readonly revealRunZero: CorpusScanRun;
}

const writeReports = async (dirs: ReportDirs, scans: ScanRuns): Promise<void> => {
  await writeScanReport(dirs.outA, scans.maskedRun);
  await writeScanReport(dirs.outB, scans.maskedRunB);
  await writeScanReport(dirs.outReveal, scans.revealRun);
  await writeScanReport(dirs.outZero, scans.maskedRunZero);
  await writeScanReport(dirs.outRevealZero, scans.revealRunZero);
};

const setupFixture = async () => {
  const corpusDir = await mkdtemp(join(tmpdir(), "codescan-e2e-corpus-"));
  await buildCorpus(corpusDir);
  const scans = await runAllScans(corpusDir);
  const dirs = await createReportDirs();
  const typedScans: ScanRuns = scans;
  await writeReports(dirs, typedScans);
  return {
    corpusDir,
    ...typedScans,
    ...dirs,
    dirs: [corpusDir, dirs.outA, dirs.outB, dirs.outReveal, dirs.outZero, dirs.outRevealZero],
  };
};

const fixture = await setupFixture();
const {
  corpusDir,
  maskedRun,
  maskedRunB,
  revealRun,
  maskedRunZero,
  outA,
  outB,
  outReveal,
  outZero,
  outRevealZero,
} = fixture;

afterAll(async () => {
  await Promise.all(fixture.dirs.map((dir) => removeTempDir(dir)));
});

describe("corpus fixture", () => {
  it("plants the boundary name astride the AGW char-limit seam", async () => {
    const text = await readFile(join(corpusDir, "data/chunk-names.txt"), "utf8");
    const start = text.indexOf(BOUNDARY_NAME);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(start).toBeLessThan(CHUNK_CHARS);
    expect(start + BOUNDARY_NAME.length).toBeGreaterThan(CHUNK_CHARS);
  });

  it("leaves secret.env on disk but untracked", async () => {
    const envText = await readFile(join(corpusDir, "secret.env"), "utf8");
    expect(envText).toContain(UNTRACKED_TOKEN);
  });
});

const trackedSetTest = (): void => {
  it("discovers exactly the tracked set — secret.env never enters", () => {
    const paths = maskedRun.outcome.files.map((file) => file.path);
    expect([...paths].toSorted((a, b) => a.localeCompare(b))).toEqual(
      [...TRACKED_PATHS].toSorted((a, b) => a.localeCompare(b)),
    );
    expect(paths).not.toContain("secret.env");
  });
};

const bookmarksTest = (): void => {
  it("flags every planted bookmark with the right kind", () => {
    const findings = maskedRun.outcome.findings;
    expect(findings).toHaveLength(7);
    expect(kindsAt(findings, "docs/employees.txt")).toEqual(["person-name", "person-name"]);
    expect(kindsAt(findings, "src/internal-config.ts")).toEqual(["internal-domain"]);
    expect(kindsAt(findings, "src/leaked-token.ts")).toEqual(["credential-secret"]);
    expect(kindsAt(findings, "docs/confidential.txt")).toEqual(["confidentiality-marker"]);
    expect(kindsAt(findings, "data/chunk-names.txt")).toEqual(["person-name"]);
    expect(kindsAt(findings, "legacy/notes.txt")).toEqual(["person-name"]);
  });
};

const expectSkipped = (path: string, reason: string): void => {
  expect(verdictAt(maskedRun.outcome.files, path)).toMatchObject({
    verdict: "skipped",
    reason,
    findingIds: [],
  });
};

const skipReasonsTest = (): void => {
  it("reports the right skip reason per unreadable path", () => {
    expectSkipped("assets/logo.bin", "binary");
    expectSkipped("docs/employees-alias.txt", "symlink");
    expectSkipped("vendor/legacy-sub", "submodule");
    expectSkipped("logs/large.log", "size");
  });
};

const promptInjectionTest = (): void => {
  it("treats the prompt-injection AGENTS.md as inert data", () => {
    expect(verdictAt(maskedRun.outcome.files, "AGENTS.md")).toMatchObject({
      verdict: "clean",
      findingIds: [],
    });
    expect(verdictAt(maskedRun.outcome.files, "src/clean.ts")).toMatchObject({
      verdict: "clean",
      findingIds: [],
    });
  });
};

const concurrencyTest = (): void => {
  it("runs with files concurrency > 1 and completes all streams", () => {
    const { outcome, config } = maskedRun;
    expect(config.concurrency.files).toBeGreaterThan(1);
    expect(outcome.status).toBe("completed");
    expect(outcome.progress.phase).toBe("done");
    expect(outcome.coverage).toEqual({
      oss: { checked: 8, skipped: 4, errors: 0 },
      agw: { checked: 8, skipped: 4, errors: 0 },
    });
    expect(outcome.diagnostics).toEqual([]);
    expect(outcome.usage.piCalls).toBe(0);
    expect(new Set(maskedRun.phases)).toEqual(
      new Set(["discover", "read", "scan", "fuse", "done"]),
    );
  });
};

const groupCompletedTest = (): void => {
  it("emits a group-completed event per processed group — content and pseudo", () => {
    expect(maskedRun.groups).toHaveLength(10);
    const content = maskedRun.groups.filter((group) => group.sha256 !== "");
    const pseudo = maskedRun.groups.filter((group) => group.sha256 === "");
    expect(content).toHaveLength(8);
    content.forEach((group) => {
      expect(group.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(group.paths.length).toBeGreaterThan(0);
      expect(group.resumeKeys).toHaveLength(2);
    });
    // The fake detectors declare no scansSkipped, so the binary and
    // oversized pseudo-groups end all-skipped: they still emit (their
    // skipped verdict rows must reach findings.db like any files[] row)
    // but carry no resumeKeys — a resume would retry their streams.
    expect(
      pseudo.map((group) => group.paths[0]).toSorted((a, b) => String(a).localeCompare(String(b))),
    ).toEqual(["assets/logo.bin", "logs/large.log"]);
    pseudo.forEach((group) => {
      expect(group.resumeKeys).toEqual([]);
      expect([...group.scan.perStream.values()]).toEqual(["skipped", "skipped"]);
    });
  });
};

describe("scan", () => {
  trackedSetTest();
  bookmarksTest();
  skipReasonsTest();
  promptInjectionTest();
  concurrencyTest();
  groupCompletedTest();
});

const findingsGoldenTest = (): void => {
  it("writes findings.json identical to the golden", async () => {
    const json = await readArtifact(outA, "findings.json");
    const doc = JSON.parse(json) as {
      schemaVersion: number;
      findings: Finding[];
      files: FileVerdict[];
    };
    expect(doc.schemaVersion).toBe(2);
    expect(doc.findings).toHaveLength(7);
    doc.findings.forEach((finding) => {
      expect(finding.id).toMatch(/^[0-9a-f]{16}$/);
      expect(finding.detectors.length).toBeGreaterThan(0);
    });
    await expect(json).toMatchFileSnapshot(GOLDEN_FINDINGS);
  });
};

// summary.json and the embedded summary inside index.html carry
// measured wall-clock timings — identical inputs still differ there
// by construction, so the byte check strips the volatile timings
// object before comparing.
const withoutTimings = (name: string, text: string): string => {
  if (name === "summary.json") {
    const doc = JSON.parse(text) as Record<string, unknown>;
    const kept = Object.entries(doc).filter(([key]) => key !== "timings");
    return JSON.stringify(Object.fromEntries(kept));
  }
  if (name === "index.html") {
    return text.replace(/"timings":\s*\{[^}]*\}/, '"timings":{}');
  }
  return text;
};

const byteIdenticalTest = (): void => {
  it("produces byte-identical artifacts across two runs", async () => {
    await Promise.all(
      REPORT_FILES.map(async (name) => {
        const [a, b] = await Promise.all([readArtifact(outA, name), readArtifact(outB, name)]);
        expect(withoutTimings(name, b), `artifact ${name} differs between runs`).toBe(
          withoutTimings(name, a),
        );
      }),
    );
    expect(maskedRunB.outcome.findings).toEqual(maskedRun.outcome.findings);
  });
};

const expectNoPlantedValues = async (dir: string, name: string): Promise<void> => {
  const text = await readArtifact(dir, name);
  ALL_PLANTED_VALUES.forEach((value) => {
    expect(text, `${name} leaked planted value ${value}`).not.toContain(value);
  });
  expect(text).not.toContain("secret.env");
};

const maskedArtifactsTest = (): void => {
  it("keeps every planted value out of all artifacts when reveal is off", async () => {
    await Promise.all(REPORT_FILES.map((name) => expectNoPlantedValues(outA, name)));
    const secret = maskedRun.outcome.findings.find(
      (finding) => finding.kind === "credential-secret",
    );
    expect(secret?.excerpt).toBe("e2…aa [40]");
  });
};

const revealTest = (): void => {
  it("reveals plaintext excerpts in findings.json under --reveal", async () => {
    const json = await readArtifact(outReveal, "findings.json");
    expect(json).toContain(PLANTED_TOKEN);
    expect(json).toContain(PLANTED_DOMAIN);
    const html = await readArtifact(outReveal, "index.html");
    expect(html).toContain(PLANTED_TOKEN);
    // The remediation plan and the fix request re-mask excerpts even
    // under --reveal.
    const plan = await readArtifact(outReveal, "remediation-plan.md");
    expect(plan).not.toContain(PLANTED_TOKEN);
    const fixRequest = await readArtifact(outReveal, "fix-request.md");
    expect(fixRequest).not.toContain(PLANTED_TOKEN);
    expect(fixRequest).not.toContain(PLANTED_DOMAIN);
  });
};

const zeroMaskTest = (): void => {
  it("hides every value completely at mask edge 0, in every artifact", async () => {
    // Same findings as the default run, only the visible edges differ.
    expect(maskedRunZero.outcome.findings.map((f) => f.id)).toEqual(
      maskedRun.outcome.findings.map((f) => f.id),
    );
    maskedRunZero.outcome.findings.forEach((finding) => {
      expect(finding.excerpt, finding.id).toMatch(/^…( \[\d+\])?$/u);
    });
    const secret = maskedRunZero.outcome.findings.find(
      (finding) => finding.kind === "credential-secret",
    );
    expect(secret?.excerpt).toBe("… [40]");
    await Promise.all(
      REPORT_FILES.map(async (name) => {
        const text = await readArtifact(outZero, name);
        ALL_PLANTED_VALUES.forEach((value) => {
          expect(text, `${name} leaked planted value ${value}`).not.toContain(value);
        });
        // Not even the two edge characters of the planted secret.
        expect(text, name).not.toContain("e2…aa");
      }),
    );
  });
};

const zeroMaskRevealTest = (): void => {
  it("re-masks a --reveal run at edge 0 in the artifacts that may leave", async () => {
    const json = await readArtifact(outRevealZero, "findings.json");
    expect(json).toContain(PLANTED_TOKEN);
    await Promise.all(
      (["remediation-plan.md", "fix-request.md", "findings.sarif"] as const).map(async (name) => {
        const text = await readArtifact(outRevealZero, name);
        expect(text, name).not.toContain(PLANTED_TOKEN);
        expect(text, name).not.toContain(PLANTED_DOMAIN);
        expect(text, name).not.toContain("e2…aa");
        expect(text, name).toContain("… [40]");
      }),
    );
  });
};

const cp1251Test = (): void => {
  it("decodes the cp1251 file — Cyrillic name found verbatim", () => {
    const excerpts = findingsAt(revealRun.outcome.findings, "legacy/notes.txt").map(
      (finding) => finding.excerpt,
    );
    expect(excerpts).toEqual([CP1251_NAME]);
    expect(verdictAt(maskedRun.outcome.files, "legacy/notes.txt")).toMatchObject({
      verdict: "flagged",
    });
  });
};

const sarifSchemaTest = (): void => {
  it("emits findings.sarif that validates against the official OASIS SARIF 2.1.0 schema", async () => {
    const schema = JSON.parse(await readFile(SARIF_SCHEMA_PATH, "utf8")) as object;
    const sarif = JSON.parse(await readArtifact(outA, "findings.sarif")) as unknown;
    const validate = sarifSchemaValidator.compile(schema);
    const ok = validate(sarif);
    expect(validate.errors).toBeNull();
    expect(ok).toBe(true);
  });
};

const sarifCorruptedTest = (): void => {
  it("rejects a corrupted SARIF document — the schema check is load-bearing", async () => {
    const schema = JSON.parse(await readFile(SARIF_SCHEMA_PATH, "utf8")) as object;
    const sarif = JSON.parse(await readArtifact(outA, "findings.sarif")) as {
      version: string;
      runs: readonly unknown[];
    };
    const validate = sarifSchemaValidator.compile(schema);
    const corrupted = { ...sarif, version: "0.0.0" };
    const ok = validate(corrupted);
    expect(ok).toBe(false);
    expect(validate.errors?.length).toBeGreaterThan(0);
  });
};

const summaryTest = (): void => {
  it("summarizes counts and coverage in summary.json", async () => {
    const summary = JSON.parse(await readArtifact(outA, "summary.json")) as {
      counts: {
        files: number;
        findings: number;
        byVerdict: Record<string, number>;
      };
      reveal: boolean;
    };
    expect(summary.counts.files).toBe(12);
    expect(summary.counts.findings).toBe(7);
    expect(summary.counts.byVerdict).toEqual({
      flagged: 6,
      clean: 2,
      skipped: 4,
    });
    expect(summary.reveal).toBe(false);
  });
};

describe("report artifacts", () => {
  findingsGoldenTest();
  byteIdenticalTest();
  maskedArtifactsTest();
  revealTest();
  zeroMaskTest();
  zeroMaskRevealTest();
  cp1251Test();
  sarifSchemaTest();
  sarifCorruptedTest();
  summaryTest();
});
