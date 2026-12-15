import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { readdir, readFile, stat, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { forEachSequential } from "../test-utils/async-fixture/async-fixture.js";
import { setField } from "../test-utils/async-fixture/mutable-fixture.js";
import {
  cleanupFixtures,
  findingsOf,
  type Fixture,
  makeRepo,
  OTHER_KEY,
  REAL_SCAN_TIMEOUT_MS,
  scan,
  TEST_KEY,
  TWO,
} from "../test-utils/async-fixture/scan-baseline.fixture.js";
import {
  detectorBuilds,
  historyPath,
} from "../test-utils/async-fixture/scan-baseline-mocks.fixture.js";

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

const MARKER = "SECRET-MARKER-must-not-leak";

const filesUnder = async (dir: string): Promise<readonly string[]> =>
  (await readdir(dir, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));

afterEach(cleanupFixtures);

describe("scan --baseline: keyed hashes (CODESCAN_BASELINE_KEY)", () => {
  it(
    "records HMAC-SHA256(key, kind NUL path NUL masked excerpt) for every path",
    async () => {
      const fixture = await makeRepo(TWO);
      const base = join(fixture.root, "base.json");
      await splitStep0003(fixture, base);
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it(
    "gives other files for other keys, and neither key suppresses the other",
    async () => {
      const fixture = await makeRepo(TWO);
      const withA = join(fixture.root, "a.json");
      await splitStep0004(fixture, withA);
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it(
    "ignores whitespace around the key",
    async () => {
      await splitStep0013();
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  splitStep0018();
});

describe("scan --baseline: unusable file", () => {
  const unusable = caseSetup0004();
  caseStep0005(unusable);
  caseStep0006(unusable);
});

function caseSetup0004(): (
  prepare: (fixture: Fixture, path: string) => Promise<void>,
) => Promise<{ code: number; err: string; out: string }> {
  return async (
    prepare: (fixture: Fixture, path: string) => Promise<void>,
  ): Promise<{ code: number; err: string; out: string }> => {
    const fixture = await makeRepo(TWO);
    const path = join(fixture.root, "base.json");
    await prepare(fixture, path);
    return scan(fixture, { baselinePath: path });
  };
}

function caseStep0005(
  unusable: (
    prepare: (fixture: Fixture, path: string) => Promise<void>,
  ) => Promise<{ code: number; err: string; out: string }>,
): void {
  it("exits 2 for a symlink without echoing its target", async () => {
    const result = await unusable(async (fixture, path) => {
      const real = join(fixture.root, "real.json");
      await writeFile(real, JSON.stringify({ version: 2, keys: [] }));
      await symlink(real, path);
    });
    expect(result.code).toBe(2);
    expect(result.err).toContain("baseline");
  });
  it("exits 2 for a FIFO without hanging", async () => {
    const result = await unusable((_, path) => {
      execFileSync("/usr/bin/mkfifo", [path]);
      return Promise.resolve();
    });
    expect(result.code).toBe(2);
  });
}

function caseStep0006(
  unusable: (
    prepare: (fixture: Fixture, path: string) => Promise<void>,
  ) => Promise<{ code: number; err: string; out: string }>,
): void {
  it("exits 2 for a file above 4 MiB", async () => {
    const result = await unusable((_, path) =>
      writeFile(path, MARKER.padEnd(4 * 1024 * 1024 + 1, "x")),
    );
    expect(result.code).toBe(2);
    expect(result.err).not.toContain(MARKER);
  });
  it("exits 2 for garbage and does not print the file content", async () => {
    const result = await unusable((_, path) => writeFile(path, `${MARKER} {not json`));
    expect(result.code).toBe(2);
    expect(result.err).not.toContain(MARKER);
    expect(result.out).not.toContain(MARKER);
  });
}

async function caseSetup0001(
  fixture: Fixture,
  base: string,
  next: string,
): Promise<{
  readonly code: number;
  readonly out: string;
  readonly err: string;
  readonly outDir: string;
}> {
  return await scan(fixture, {
    baselinePath: base,
    writeBaselinePath: next,
  });
}

async function caseSetup0002(
  context: Readonly<{
    readonly base: string;
    readonly next: string;
    readonly first: {
      readonly code: number;
      readonly out: string;
      readonly err: string;
      readonly outDir: string;
    };
    readonly second: {
      readonly code: number;
      readonly out: string;
      readonly err: string;
      readonly outDir: string;
    };
  }>,
): Promise<{
  baseline: { files: string[]; known: string };
  reports: { files: string[]; known: string };
  history: { files: readonly string[]; known: string };
}> {
  return splitStep0002(context);
}

async function caseStep0003(groups: {
  baseline: { files: string[]; known: string };
  reports: { files: string[]; known: string };
  history: { files: readonly string[]; known: string };
}): Promise<void> {
  expect(groups.history.files.length).toBeGreaterThan(0);
  await forEachSequential(Object.entries(groups), async ([name, { files, known }]) => {
    const bytes = await Promise.all(files.map((file) => readFile(file)));
    // Positive control: the searched bytes do hold a known string, so a
    // search that finds nothing is not a search over empty files.
    expect(
      bytes.some((buffer) => buffer.includes(known)),
      `${name} holds ${known}`,
    ).toBe(true);
    Array.from(bytes.entries()).forEach(([index, buffer]) => {
      {
        expect(buffer.includes(TEST_KEY), files[index]).toBe(false);
      }
    });
  });
}

function splitStep0001(): void {
  it(
    "keeps the key out of the output when the baseline cannot be read or written",
    async () => {
      const fixture = await makeRepo(TWO);
      const garbage = join(fixture.root, "garbage.json");
      await writeFile(garbage, "{not json");
      // The helper asserts the absence of the key in stdout and stderr.
      const read = await scan(fixture, { baselinePath: garbage });
      const missing = await scan(fixture, {
        baselinePath: join(fixture.root, "missing.json"),
      });
      const write = await scan(fixture, {
        writeBaselinePath: join(fixture.root, "no", "such", "base.json"),
      });
      expect([read.code, missing.code, write.code]).toEqual([2, 2, 2]);
    },
    REAL_SCAN_TIMEOUT_MS,
  );
}

async function splitStep0002(
  context: Readonly<{
    readonly base: string;
    readonly next: string;
    readonly first: {
      readonly code: number;
      readonly out: string;
      readonly err: string;
      readonly outDir: string;
    };
    readonly second: {
      readonly code: number;
      readonly out: string;
      readonly err: string;
      readonly outDir: string;
    };
  }>,
): Promise<{
  baseline: { files: string[]; known: string };
  reports: { files: string[]; known: string };
  history: { files: readonly string[]; known: string };
}> {
  return splitStep0019(context);
}

async function splitStep0003(fixture: Fixture, base: string): Promise<void> {
  const run = await scan(fixture, { writeBaselinePath: base });
  const expected = (await findingsOf(run.outDir))
    .flatMap((finding) =>
      finding.paths.map((path) =>
        createHmac("sha256", TEST_KEY)
          .update([finding.kind, path, finding.excerpt].join("\0"))
          .digest("hex"),
      ),
    )
    .toSorted();
  const parsed = JSON.parse(await readFile(base, "utf8")) as {
    version: number;
    keys: string[];
  };
  expect(expected).toHaveLength(2);
  expect(parsed).toEqual({ version: 2, keys: expected });
}

async function splitStep0004(fixture: Fixture, withA: string): Promise<void> {
  const withB = join(fixture.root, "b.json");
  await scan(fixture, { writeBaselinePath: withA, key: TEST_KEY });
  await scan(fixture, { writeBaselinePath: withB, key: OTHER_KEY });
  const keysA = (JSON.parse(await readFile(withA, "utf8")) as { keys: string[] }).keys;
  const keysB = (JSON.parse(await readFile(withB, "utf8")) as { keys: string[] }).keys;
  expect(keysA).toHaveLength(2);
  expect(keysA.filter((key) => keysB.includes(key))).toEqual([]);
  const wrong = await scan(fixture, {
    baselinePath: withA,
    key: OTHER_KEY,
  });
  expect(wrong.code).toBe(1);
  expect(wrong.out).toContain("0 findings suppressed by baseline");
  const right = await scan(fixture, { baselinePath: withA, key: TEST_KEY });
  expect(right.code).toBe(0);
  expect(right.out).toContain("2 findings suppressed by baseline");
}

async function splitStep0005(fixture: Fixture, key: string | undefined): Promise<void> {
  const base = join(fixture.root, "base.json");
  await scan(fixture, { writeBaselinePath: base });
  setField(detectorBuilds, "count", 0);
  await forEachSequential(
    [{ baselinePath: base }, { writeBaselinePath: join(fixture.root, "new.json") }],
    async (flags) => {
      const result = await scan(fixture, { ...flags, key });
      expect(result.code).toBe(2);
      expect(result.err).toContain("CODESCAN_BASELINE_KEY");
      expect(result.err).toContain("at least 16 characters");
      expect(result.err).toContain("openssl rand -hex 32");
      expect(result.out).toBe("");
    },
  );
  expect(detectorBuilds.count).toBe(0);
  await expect(stat(join(fixture.root, "new.json"))).rejects.toThrow();
}

async function splitStep0006(fixture: Fixture): Promise<void> {
  const empty = join(fixture.root, "empty.json");
  await writeFile(empty, JSON.stringify({ version: 2, keys: [] }));
  expect((await scan(fixture, { baselinePath: empty })).err).not.toContain("baseline keys matched");
  const base = join(fixture.root, "base.json");
  await scan(fixture, { writeBaselinePath: base });
  await fixture.put("a.txt", "secret:ot_other_value_04\n");
  const partial = await scan(fixture, { baselinePath: base });
  expect(partial.err).not.toContain("baseline keys matched");
  const clean = await makeRepo({ "a.txt": "nothing\n" });
  const withKeys = join(clean.root, "keys.json");
  await writeFile(withKeys, JSON.stringify({ version: 2, keys: ["a".repeat(64)] }));
  const none = await scan(clean, { baselinePath: withKeys });
  expect(none.code).toBe(0);
  expect(none.err).not.toContain("baseline keys matched");
}

function splitStep0007(): void {
  it(
    "keeps the key out of the reports, the history (with -wal/-shm) and the baseline file",
    async () => {
      const fixture = await makeRepo(TWO);
      const base = join(fixture.root, "base.json");
      const next = join(fixture.root, "next.json");
      const first = await scan(fixture, { writeBaselinePath: base });
      const second = await caseSetup0001(fixture, base, next);
      const groups = await caseSetup0002({ base, next, first, second });
      await caseStep0003(groups);
    },
    REAL_SCAN_TIMEOUT_MS,
  );
  splitStep0001();
}

async function splitStep0008(): Promise<void> {
  const fixture = await makeRepo(TWO);
  const base = join(fixture.root, "base.json");
  await scan(fixture, { writeBaselinePath: base });
  const wrong = await scan(fixture, {
    baselinePath: base,
    key: OTHER_KEY,
  });
  expect(wrong.code).toBe(1);
  const warning =
    "warning: 0 of 2 baseline keys matched; was the baseline built with another CODESCAN_BASELINE_KEY?";
  expect(wrong.err.split(warning)).toHaveLength(2);
  expect((await scan(fixture, { baselinePath: base })).err).not.toContain("baseline keys matched");
}

function splitStep0009(): void {
  it(
    "exits 2 for an unknown file version",
    async () => {
      const fixture = await makeRepo(TWO);
      const base = join(fixture.root, "future.json");
      await writeFile(base, JSON.stringify({ version: 3, keys: [] }));
      const result = await scan(fixture, { baselinePath: base });
      expect(result.code).toBe(2);
      expect(detectorBuilds.count).toBe(0);
    },
    REAL_SCAN_TIMEOUT_MS,
  );
  splitStep0007();
}

function splitStep0010(): void {
  it(
    "exits 2 for a version 1 (unkeyed) file before scanning, with the migration hint",
    async () => {
      const fixture = await makeRepo(TWO);
      const base = join(fixture.root, "old.json");
      await writeFile(base, JSON.stringify({ version: 1, keys: ["a".repeat(64)] }));
      const result = await scan(fixture, { baselinePath: base });
      expect(result.code).toBe(2);
      expect(result.err).toContain("is version 1 (unkeyed sha256)");
      expect(result.err).toContain("run once with --write-baseline only (without --baseline)");
      expect(result.err).toContain("CODESCAN_BASELINE_KEY");
      expect(detectorBuilds.count).toBe(0);
    },
    REAL_SCAN_TIMEOUT_MS,
  );
  splitStep0009();
}

function splitStep0011(): void {
  it(
    "needs no key without a baseline flag and does not use one",
    async () => {
      const fixture = await makeRepo(TWO);
      const result = await scan(fixture, { key: undefined });
      expect(result.code).toBe(1);
      expect(result.err).not.toContain("CODESCAN_BASELINE_KEY");
    },
    REAL_SCAN_TIMEOUT_MS,
  );
  splitStep0010();
}

function splitStep0012(): void {
  it(
    "warns once, without changing the exit code, when no baseline key matched",
    async () => {
      await splitStep0008();
    },
    REAL_SCAN_TIMEOUT_MS,
  );
  it(
    "does not warn about the key for an empty baseline, a clean scan or a partial match",
    async () => {
      const fixture = await makeRepo(TWO);
      await splitStep0006(fixture);
    },
    REAL_SCAN_TIMEOUT_MS,
  );
  splitStep0011();
}

async function splitStep0013(): Promise<void> {
  const fixture = await makeRepo(TWO);
  const base = join(fixture.root, "base.json");
  await scan(fixture, { writeBaselinePath: base, key: `${TEST_KEY}\n` });
  const result = await scan(fixture, {
    baselinePath: base,
    key: ` ${TEST_KEY}`,
  });
  expect(result.code).toBe(0);
}

async function splitStep0014(): Promise<void> {
  const fixture = await makeRepo(TWO);
  const base = join(fixture.root, "base.json");
  const key = "abcd".repeat(4);
  expect(key).toHaveLength(16);
  const written = await scan(fixture, { writeBaselinePath: base, key });
  expect(written.code).toBe(1);
  const read = await scan(fixture, { baselinePath: base, key });
  expect(read.code).toBe(0);
}

async function splitStep0015(key: string | undefined): Promise<void> {
  const fixture = await makeRepo(TWO);
  const old = join(fixture.root, "old.json");
  await writeFile(old, JSON.stringify({ version: 1, keys: [] }));
  const home = dirname(historyPath.value);
  const keyed = await scan(fixture, { baselinePath: old, key });
  const unkeyed = await scan(fixture, { baselinePath: old });
  expect([keyed.code, unkeyed.code]).toEqual([2, 2]);
  await expect(stat(home)).rejects.toThrow();
}

function splitStep0016(): void {
  it.each([
    ["no key", undefined],
    ["a short key", "abc"],
  ])(
    "opens no history before it rejects %s or a version 1 file",
    async (_, key) => {
      await splitStep0015(key);
    },
    REAL_SCAN_TIMEOUT_MS,
  );
  splitStep0012();
}

function splitStep0017(): void {
  it(
    "accepts a key of exactly 16 characters",
    async () => {
      await splitStep0014();
    },
    REAL_SCAN_TIMEOUT_MS,
  );
  splitStep0016();
}

function splitStep0018(): void {
  it.each([
    ["is not set", undefined],
    ["is empty", ""],
    ["is only whitespace", "                    \n\t"],
    ["is 15 characters", "abc".repeat(5)],
    ["is 16 characters, but 12 once the padding is trimmed", "  abcdabcdabcd  "],
  ])(
    "exits 2 before any detector starts when the key %s",
    async (_, key) => {
      const fixture = await makeRepo(TWO);
      await splitStep0005(fixture, key);
    },
    REAL_SCAN_TIMEOUT_MS,
  );
  splitStep0017();
}

async function splitStep0019(context: SplitType0001): SplitType0002 {
  const { base, next, first, second } = context;
  return {
    baseline: { files: [base, next], known: '"version":2' },
    reports: {
      files: [...(await filesUnder(first.outDir)), ...(await filesUnder(second.outDir))],
      known: "credential-secret",
    },
    history: {
      files: await filesUnder(dirname(historyPath.value)),
      known: "a.txt",
    },
  };
}

type SplitType0001 = Readonly<{
  readonly base: string;
  readonly next: string;
  readonly first: {
    readonly code: number;
    readonly out: string;
    readonly err: string;
    readonly outDir: string;
  };
  readonly second: {
    readonly code: number;
    readonly out: string;
    readonly err: string;
    readonly outDir: string;
  };
}>;
type SplitType0002 = Promise<{
  baseline: { files: string[]; known: string };
  reports: { files: string[]; known: string };
  history: { files: readonly string[]; known: string };
}>;
