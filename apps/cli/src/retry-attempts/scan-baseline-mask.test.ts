import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, expect, it, vi } from "vitest";

import { forEachSequential } from "../test-utils/async-fixture/async-fixture.js";
import {
  cleanupFixtures,
  findingsOf,
  makeRepo,
  OTHER_KEY,
  REAL_SCAN_TIMEOUT_MS,
  scan,
  TWO,
} from "../test-utils/async-fixture/scan-baseline.fixture.js";

vi.mock("@codescan/history", async (importOriginal) =>
  (await import("../test-utils/async-fixture/scan-baseline-mocks.fixture.js")).historyMock(
    importOriginal,
  ),
);
vi.mock("@codescan/detectors", async (importOriginal) =>
  (await import("../test-utils/async-fixture/scan-baseline-mocks.fixture.js")).detectorsMock(
    importOriginal,
  ),
);
vi.mock("../preflight/preflight.js", async () =>
  (await import("../test-utils/async-fixture/scan-baseline-mocks.fixture.js")).preflightMock(),
);
vi.mock("../viewer-template.js", async () =>
  (await import("../test-utils/async-fixture/scan-baseline-mocks.fixture.js")).viewerTemplateMock(),
);

afterEach(cleanupFixtures);

const CLOCK_FIELDS = new Set(["generatedAt", "durationMs", "timings"]);
const NOTE = "--mask-edge";
const VALUE = "al_alpha_value_01";
const ONE = { "a.txt": `secret:${VALUE}\n` } as const;

const summaryWithoutClock = (text: string | undefined): unknown =>
  Object.fromEntries(
    Object.entries(JSON.parse(text ?? "{}") as Record<string, unknown>).filter(
      ([key]) => !CLOCK_FIELDS.has(key),
    ),
  );

const reportArtifacts = async (outDir: string): Promise<Record<string, string>> =>
  Object.fromEntries(
    await Promise.all(
      [
        "findings.json",
        "summary.json",
        "remediation-plan.md",
        "fix-request.md",
        "findings.sarif",
        "index.html",
      ].map(async (name) => [name, await readFile(join(outDir, name), "utf8")] as const),
    ),
  );

it(
  "suppresses findings when the baseline and the scan use the same mask width",
  async () => {
    const fixture = await makeRepo(TWO);
    const base = join(fixture.root, "base-width-zero.json");
    expect((await scan(fixture, { writeBaselinePath: base, maskEdge: 0 })).code).toBe(1);

    const same = await scan(fixture, { baselinePath: base, maskEdge: 0 });
    expect(same.code).toBe(0);
    expect(same.out).toContain("2 findings suppressed by baseline");
    expect(same.err).not.toContain("baseline keys matched");

    // --reveal masks the raw value at the same width before hashing, so
    // its keys equal a normal run's of that width.
    const revealed = await scan(fixture, {
      baselinePath: base,
      maskEdge: 0,
      reveal: true,
    });
    expect(revealed.code).toBe(0);
    expect(revealed.out).toContain("2 findings suppressed by baseline");
  },
  REAL_SCAN_TIMEOUT_MS,
);

it(
  "does not match a baseline written at another mask width",
  async () => {
    const fixture = await makeRepo(TWO);
    const baseZero = join(fixture.root, "base-width-zero.json");
    await scan(fixture, { writeBaselinePath: baseZero, maskEdge: 0 });
    // A baseline written at the default width does not match width 0 ...
    const baseDefault = join(fixture.root, "base-default.json");
    await scan(fixture, { writeBaselinePath: baseDefault });
    const mismatch = await scan(fixture, {
      baselinePath: baseDefault,
      maskEdge: 0,
    });
    expect(mismatch.code).toBe(1);
    expect(mismatch.err).toContain("warning: 0 of 2 baseline keys matched");
    expect(mismatch.err).toContain(`${NOTE} 0`);
    // ... and the baseline of width 0 does not match the default width.
    const back = await scan(fixture, { baselinePath: baseZero });
    expect(back.code).toBe(1);
    expect(back.err).toContain("warning: 0 of 2 baseline keys matched");
    expect(back.err).not.toContain(NOTE);
  },
  REAL_SCAN_TIMEOUT_MS,
);

it(
  "--write-baseline under --reveal keys at the run width, not at the default",
  async () => {
    const fixture = await makeRepo(TWO);
    await forEachSequential([0, 1] as const, async (maskEdge) => {
      const base = join(fixture.root, `reveal-${String(maskEdge)}.json`);
      const written = await scan(fixture, {
        writeBaselinePath: base,
        reveal: true,
        maskEdge,
      });
      expect(written.code).toBe(1);

      // A normal run of the same width finds exactly those keys.
      const plain = await scan(fixture, { baselinePath: base, maskEdge });
      expect(plain.code).toBe(0);
      expect(plain.out).toContain("2 findings suppressed by baseline");
      expect(plain.err).not.toContain("baseline keys matched");
      // The default width does not.
      const other = await scan(fixture, { baselinePath: base });
      expect(other.code).toBe(1);
      expect(other.err).toContain("warning: 0 of 2 baseline keys matched");
    });
  },
  REAL_SCAN_TIMEOUT_MS,
);

it(
  "a value up to 8 characters keeps its key at every width, a longer one does not",
  async () => {
    const fixture = await makeRepo({
      "a.txt": "secret:abc12\n",
      "b.txt": "secret:al_alpha_value_01\n",
    });
    const base = join(fixture.root, "base.json");
    await scan(fixture, { writeBaselinePath: base });

    const narrow = await scan(fixture, { baselinePath: base, maskEdge: 0 });
    // The short value masks to a bare ellipsis at width 2 and at width 0,
    // so its key matches; the long one has other edges and stays open.
    expect(narrow.code).toBe(1);
    expect(narrow.out).toContain("1 finding suppressed by baseline");
    expect(narrow.err).not.toContain("baseline keys matched");
  },
  REAL_SCAN_TIMEOUT_MS,
);

it(
  "keeps the default-width warning byte for byte",
  async () => {
    const fixture = await makeRepo(TWO);
    const base = join(fixture.root, "base.json");
    await scan(fixture, { writeBaselinePath: base });
    const wrong = await scan(fixture, {
      baselinePath: base,
      key: OTHER_KEY,
      maskEdge: 2,
    });
    const lines = wrong.err.split("\n").filter((line) => /^(warning|note):/.test(line));
    expect(lines).toEqual([
      "warning: 0 of 2 baseline keys matched; was the baseline built with another CODESCAN_BASELINE_KEY?",
    ]);
  },
  REAL_SCAN_TIMEOUT_MS,
);

it(
  "at width 0 a value of another length is a new finding, one of equal length is not",
  async () => {
    const fixture = await makeRepo({ "a.txt": "secret:al_alpha_value_01\n" });
    const base = join(fixture.root, "base.json");
    await scan(fixture, { writeBaselinePath: base, maskEdge: 0 });

    // Same length (17), other characters: width 0 cannot tell them apart.
    await fixture.put("a.txt", "secret:zz_omega_value_99\n");
    const sameLength = await scan(fixture, {
      baselinePath: base,
      maskEdge: 0,
    });
    expect(sameLength.code).toBe(0);
    // At the default width the edges differ, so the swap is seen.
    const baseDefault = join(fixture.root, "base-default.json");
    await fixture.put("a.txt", "secret:al_alpha_value_01\n");
    await scan(fixture, { writeBaselinePath: baseDefault });
    await fixture.put("a.txt", "secret:zz_omega_value_99\n");
    expect((await scan(fixture, { baselinePath: baseDefault })).code).toBe(1);

    // Another length: the key differs at every width.
    await fixture.put("a.txt", "secret:al_alpha_value_0123456\n");
    const longer = await scan(fixture, { baselinePath: base, maskEdge: 0 });
    expect(longer.code).toBe(1);
  },
  REAL_SCAN_TIMEOUT_MS,
);

it(
  "writes '… [N]' and no character of the value anywhere at width 0",
  async () => {
    const fixture = await makeRepo(ONE);
    const result = await scan(fixture, { maskEdge: 0 });
    expect(result.code).toBe(1);
    const docs = await reportArtifacts(result.outDir);
    expect((await findingsOf(result.outDir))[0]?.excerpt).toBe("… [17]");
    Object.entries(docs).forEach(([name, text]) => {
      expect(text, name).not.toContain(VALUE);
      expect(text, name).not.toContain("al_");
      expect(text, name).not.toContain("al…");
    });
    expect(docs["remediation-plan.md"]).toContain("… [17]");
  },
  REAL_SCAN_TIMEOUT_MS,
);

it(
  "keeps the default report and keeps width 1 between the two",
  async () => {
    const fixture = await makeRepo(ONE);
    const byDefault = await scan(fixture);
    expect((await findingsOf(byDefault.outDir))[0]?.excerpt).toBe("al…01 [17]");
    const explicit = await scan(fixture, { maskEdge: 2 });
    const one = await scan(fixture, { maskEdge: 1 });
    expect((await findingsOf(one.outDir))[0]?.excerpt).toBe("a…1 [17]");
    // An explicit default is the default: every artifact is identical
    // apart from the run's own clock readings.
    const a = await reportArtifacts(byDefault.outDir);
    const b = await reportArtifacts(explicit.outDir);
    ["findings.json", "remediation-plan.md", "fix-request.md", "findings.sarif"].forEach((name) => {
      expect(b[name], name).toBe(a[name]);
    });
    expect(summaryWithoutClock(b["summary.json"])).toEqual(summaryWithoutClock(a["summary.json"]));
  },
  REAL_SCAN_TIMEOUT_MS,
);

it(
  "re-masks the raw --reveal value at the width in the plan, the fix request and SARIF",
  async () => {
    const fixture = await makeRepo(ONE);
    const revealed = await scan(fixture, { reveal: true, maskEdge: 0 });
    const docs = await reportArtifacts(revealed.outDir);
    // findings.json keeps the raw value under --reveal ...
    expect((await findingsOf(revealed.outDir))[0]?.excerpt).toBe(VALUE);
    // ... the artifacts that may leave the perimeter never do.
    ["remediation-plan.md", "fix-request.md", "findings.sarif"].forEach((name) => {
      expect(docs[name], name).not.toContain(VALUE);
      expect(docs[name], name).not.toContain("al_");
      expect(docs[name], name).toContain("… [17]");
    });
    const wide = await scan(fixture, { reveal: true });
    const wideDocs = await reportArtifacts(wide.outDir);
    ["remediation-plan.md", "fix-request.md", "findings.sarif"].forEach((name) => {
      expect(wideDocs[name], name).toContain("al…01 [17]");
    });
  },
  REAL_SCAN_TIMEOUT_MS,
);
