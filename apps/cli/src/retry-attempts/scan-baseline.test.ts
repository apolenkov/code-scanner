// Scan baseline (spec cli-contract-baseline, scan baseline): the real scan
// composition on a temp git repo with an offline stand-in for the oss
// stream. Every line "secret:<word>" becomes one masked finding, so the
// tests control kind, path, excerpt and line without any external tool. The
// pipeline masks excerpts ("ab…yz [N]"), so fixture values differ in their
// edges and length.

import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  cleanupFixtures,
  makeRepo,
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

describe("scan --write-baseline / --baseline", () => {
  it(
    "records the findings, then suppresses them without touching the report",
    async () => {
      const fixture = await makeRepo(TWO);
      const base = join(fixture.root, "base.json");

      const first = await scan(fixture, { writeBaselinePath: base });
      expect(first.code).toBe(1);

      const second = await scan(fixture, { baselinePath: base });
      expect(second.code).toBe(0);
      expect(second.out).toContain("2 findings suppressed by baseline");

      const reportOf = async (
        outDir: string,
      ): Promise<{
        findings: readonly { id: string }[];
        counts: unknown;
      }> => {
        return splitStep0021(outDir);
      };
      const before = await reportOf(first.outDir);
      const after = await reportOf(second.outDir);
      expect(after.findings).toHaveLength(2);
      expect(after.findings).toEqual(before.findings);
      expect(after.counts).toEqual(before.counts);
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  splitStep0020();
});

async function splitStep0001(): Promise<void> {
  const fixture = await makeRepo(TWO);
  const base = join(fixture.root, "base.json");
  await scan(fixture, { writeBaselinePath: base });
  const text = await readFile(base, "utf8");
  const parsed = JSON.parse(text) as { version: number; keys: string[] };
  expect(parsed.version).toBe(2);
  expect(parsed.keys).toHaveLength(2);
  expect(parsed.keys).toEqual([...parsed.keys].sort());
  parsed.keys.forEach((key) => {
    expect(key).toMatch(/^[0-9a-f]{64}$/);
  });
  expect(text).not.toContain("alpha");
  expect(text).not.toContain("value");
  expect(text).not.toContain("a.txt");
  expect((await stat(base)).mode & 0o777).toBe(0o600);
}

async function splitStep0002(): Promise<void> {
  const fixture = await makeRepo(TWO);
  const base = join(fixture.root, "base.json");
  await scan(fixture, { writeBaselinePath: base });
  await fixture.put("c.txt", "secret:ga_gamma_value_03\n");
  const next = join(fixture.root, "next.json");
  const result = await scan(fixture, {
    baselinePath: base,
    writeBaselinePath: next,
  });
  expect(result.code).toBe(1);
  const keys = (JSON.parse(await readFile(next, "utf8")) as { keys: string[] }).keys;
  expect(keys).toHaveLength(3);
  expect((await scan(fixture, { baselinePath: next })).code).toBe(0);
}

function splitStep0003(): void {
  it(
    "exits 2 when the baseline cannot be written",
    async () => {
      const fixture = await makeRepo(TWO);
      const result = await scan(fixture, {
        writeBaselinePath: join(fixture.root, "no", "such", "base.json"),
      });
      expect(result.code).toBe(2);
      expect(result.err).toContain("baseline");
    },
    REAL_SCAN_TIMEOUT_MS,
  );
}

async function splitStep0004(): Promise<void> {
  const fixture = await makeRepo(TWO);
  const masked = join(fixture.root, "masked.json");
  const revealed = join(fixture.root, "revealed.json");
  await scan(fixture, { writeBaselinePath: masked });
  await scan(fixture, { writeBaselinePath: revealed, reveal: true });
  expect(await readFile(revealed, "utf8")).toBe(await readFile(masked, "utf8"));
  const result = await scan(fixture, {
    baselinePath: masked,
    reveal: true,
  });
  expect(result.code).toBe(0);
  expect(result.out).toContain("2 findings suppressed by baseline");
}

function splitStep0005(): void {
  it(
    "prints no suppressed count without --baseline",
    async () => {
      const fixture = await makeRepo(TWO);
      const result = await scan(fixture);
      expect(result.code).toBe(1);
      expect(result.out).not.toContain("suppressed");
    },
    REAL_SCAN_TIMEOUT_MS,
  );
  splitStep0003();
}

async function splitStep0006(): Promise<void> {
  const fixture = await makeRepo({
    "a.txt": "secret:al_alpha_value_01\nsecret:al_bravo_value_01\n",
  });
  const base = join(fixture.root, "base.json");
  await scan(fixture, { writeBaselinePath: base });
  const keys = (JSON.parse(await readFile(base, "utf8")) as { keys: string[] }).keys;
  expect(keys).toHaveLength(2);
  expect(keys[0]).toBe(keys[1]);
  const result = await scan(fixture, { baselinePath: base });
  expect(result.code).toBe(0);
  expect(result.out).toContain("2 findings suppressed by baseline");
}

async function splitStep0007(): Promise<void> {
  const fixture = await makeRepo(TWO);
  const inside = join(fixture.repo, "base.json");
  const written = await scan(fixture, { writeBaselinePath: inside });
  expect(written.err).toContain("baseline file is inside the scanned tree");
  const read = await scan(fixture, { baselinePath: inside });
  expect(read.code).toBe(0);
  expect(read.err).toContain("baseline file is inside the scanned tree");
  const outside = join(fixture.root, "base.json");
  await scan(fixture, { writeBaselinePath: outside });
  const quiet = await scan(fixture, { baselinePath: outside });
  expect(quiet.err).not.toContain("inside the scanned tree");
}

async function splitStep0008(): Promise<void> {
  const fixture = await makeRepo(TWO);
  const base = join(fixture.root, "base.json");
  await scan(fixture, { writeBaselinePath: base });
  const before = await readFile(base, "utf8");
  await fixture.put("c.txt", "stop-now\n");
  const result = await scan(fixture, {
    baselinePath: base,
    writeBaselinePath: base,
  });
  expect(result.err).toContain("baseline not written");
  expect(await readFile(base, "utf8")).toBe(before);
}

function splitStep0009(): void {
  it(
    "takes the same keys under --reveal and never hashes the raw value",
    async () => {
      await splitStep0004();
    },
    REAL_SCAN_TIMEOUT_MS,
  );
  it(
    "keeps the previous baseline when the scan stops before completing",
    async () => {
      await splitStep0008();
    },
    REAL_SCAN_TIMEOUT_MS,
  );
  splitStep0005();
}

function splitStep0010(): void {
  it(
    "records the full key set of the run when both flags are given",
    async () => {
      await splitStep0002();
    },
    REAL_SCAN_TIMEOUT_MS,
  );
  splitStep0009();
}

function splitStep0011(): void {
  it(
    "leaves --no-fail as it is",
    async () => {
      const fixture = await makeRepo(TWO);
      const base = join(fixture.root, "base.json");
      await scan(fixture, { writeBaselinePath: base });
      await fixture.put("c.txt", "secret:ga_gamma_value_03\n");

      const result = await scan(fixture, { baselinePath: base, noFail: true });
      expect(result.code).toBe(0);
      expect(result.out).toContain("2 findings suppressed by baseline");
    },
    REAL_SCAN_TIMEOUT_MS,
  );
  splitStep0010();
}

function splitStep0012(): void {
  it(
    "reports zero suppressed findings when nothing matches the baseline",
    async () => {
      const fixture = await makeRepo(TWO);
      const base = join(fixture.root, "base.json");
      await scan(fixture, { writeBaselinePath: base });
      await fixture.put("a.txt", "secret:ot_other_value_04\n");
      await fixture.put("b.txt", "secret:an_another_value_05\n");

      const result = await scan(fixture, { baselinePath: base });
      expect(result.code).toBe(1);
      expect(result.out).toContain("0 findings suppressed by baseline");
    },
    REAL_SCAN_TIMEOUT_MS,
  );
  splitStep0011();
}

function splitStep0013(): void {
  it(
    "records repeated keys for findings that share a mask and reads them back",
    async () => {
      await splitStep0006();
    },
    REAL_SCAN_TIMEOUT_MS,
  );
  it(
    "warns when the baseline file sits inside the scanned tree",
    async () => {
      await splitStep0007();
    },
    REAL_SCAN_TIMEOUT_MS,
  );
  splitStep0012();
}

function splitStep0014(): void {
  it(
    "keeps a rotated value suppressed when the mask and place are the same",
    async () => {
      const fixture = await makeRepo({ "a.txt": "secret:al_alpha_value_01\n" });
      const base = join(fixture.root, "base.json");
      await scan(fixture, { writeBaselinePath: base });
      // Known suppression: the key digests the mask, not the value, so a
      // rotation that keeps the edges and the length is invisible to it.
      await fixture.put("a.txt", "secret:al_omega_value_01\n");

      const result = await scan(fixture, { baselinePath: base });
      expect(result.code).toBe(0);
      expect(result.out).toContain("1 finding suppressed by baseline");
    },
    REAL_SCAN_TIMEOUT_MS,
  );
  splitStep0013();
}

function splitStep0015(): void {
  it(
    "never suppresses a second short value: both mask to an ellipsis",
    async () => {
      const fixture = await makeRepo({ "a.txt": "secret:abc\n" });
      const base = join(fixture.root, "base.json");
      await scan(fixture, { writeBaselinePath: base });
      await fixture.put("a.txt", "secret:abc\nsecret:xyz\n");

      const result = await scan(fixture, { baselinePath: base });
      expect(result.code).toBe(1);
      expect(result.out).toContain("1 finding suppressed by baseline");
    },
    REAL_SCAN_TIMEOUT_MS,
  );
  splitStep0014();
}

function splitStep0016(): void {
  it(
    "does not let one accepted finding hide a new value with the same mask",
    async () => {
      const fixture = await makeRepo({ "a.txt": "secret:al_alpha_value_01\n" });
      const base = join(fixture.root, "base.json");
      await scan(fixture, { writeBaselinePath: base });
      // Same kind, path and mask ("al…01 [17]"): a second finding, not a repeat.
      await fixture.put("a.txt", "secret:al_alpha_value_01\nsecret:al_bravo_value_01\n");

      const result = await scan(fixture, { baselinePath: base });
      expect(result.code).toBe(1);
      expect(result.out).toContain("2 findings in 1 file");
      expect(result.out).toContain("1 finding suppressed by baseline");
    },
    REAL_SCAN_TIMEOUT_MS,
  );
  splitStep0015();
}

function splitStep0017(): void {
  it(
    "suppresses a duplicate group only when every path of it is known",
    async () => {
      const fixture = await makeRepo(TWO);
      const base = join(fixture.root, "base.json");
      await scan(fixture, { writeBaselinePath: base });
      // c.txt joins the content-hash group of a.txt: one finding, two paths.
      await fixture.put("c.txt", "secret:al_alpha_value_01\n");

      const result = await scan(fixture, { baselinePath: base });
      expect(result.code).toBe(1);
      expect(result.out).toContain("1 finding suppressed by baseline");
    },
    REAL_SCAN_TIMEOUT_MS,
  );
  splitStep0016();
}

function splitStep0018(): void {
  it(
    "keeps a finding suppressed after lines are inserted above it",
    async () => {
      const fixture = await makeRepo(TWO);
      const base = join(fixture.root, "base.json");
      await scan(fixture, { writeBaselinePath: base });
      await fixture.put("a.txt", "\n\n\nnote\nsecret:al_alpha_value_01\n");

      const result = await scan(fixture, { baselinePath: base });
      expect(result.code).toBe(0);
      expect(result.out).toContain("2 findings suppressed by baseline");
    },
    REAL_SCAN_TIMEOUT_MS,
  );
  splitStep0017();
}

function splitStep0019(): void {
  it(
    "does not suppress a new finding and still counts the known ones",
    async () => {
      const fixture = await makeRepo(TWO);
      const base = join(fixture.root, "base.json");
      await scan(fixture, { writeBaselinePath: base });
      await fixture.put("c.txt", "secret:ga_gamma_value_03\n");

      const result = await scan(fixture, { baselinePath: base });
      expect(result.code).toBe(1);
      expect(result.out).toContain("3 findings in 3 files");
      expect(result.out).toContain("2 findings suppressed by baseline");
    },
    REAL_SCAN_TIMEOUT_MS,
  );
  splitStep0018();
}

function splitStep0020(): void {
  it(
    "writes only sorted keyed hashes with mode 0600 and no finding text",
    async () => {
      await splitStep0001();
    },
    REAL_SCAN_TIMEOUT_MS,
  );
  splitStep0019();
}

async function splitStep0021(
  outDir: string,
): Promise<{ findings: readonly { id: string }[]; counts: unknown }> {
  const findings = JSON.parse(await readFile(join(outDir, "findings.json"), "utf8")) as {
    findings: readonly { id: string }[];
  };
  const summary = JSON.parse(await readFile(join(outDir, "summary.json"), "utf8")) as {
    counts: unknown;
  };
  return { findings: findings.findings, counts: summary.counts };
}
