// Scan baseline (spec cli-contract, scan baseline): the real scan
// composition on a temp git repo with an offline stand-in for the oss
// stream. Every line "secret:<word>" becomes one masked finding, so the
// tests control kind, path, excerpt and line without any external tool. The
// pipeline masks excerpts ("ab…yz [N]"), so fixture values differ in their
// edges and length.

import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import type { ScanArgs } from "./args.js";
import type { Io } from "./io.js";
import { runScanCommand } from "./scan-command.js";

const REAL_SCAN_TIMEOUT_MS = 30_000;
const MARKER = "SECRET-MARKER-must-not-leak";
// Synthetic keys only; the real CODESCAN_BASELINE_KEY never enters a test.
const TEST_KEY = "abc".repeat(8);
const OTHER_KEY = "xyz".repeat(8);

const historyPath = vi.hoisted(() => ({ value: "" }));
const detectorBuilds = vi.hoisted(() => ({ count: 0 }));

vi.mock("@codescan/history", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@codescan/history")>();
  return { ...actual, defaultHistoryPath: () => historyPath.value };
});

vi.mock("@codescan/detectors", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@codescan/detectors")>();
  return {
    ...actual,
    createOssDetector: () => {
      detectorBuilds.count += 1;
      return {
        id: "oss",
        version: "oss@fixture",
        close: () => Promise.resolve(),
        scan: ({ item }: { readonly item: { readonly text: string } }) =>
          Promise.resolve({
            status: "ok" as const,
            findings: item.text.split("\n").flatMap((line, index) => {
              if (line === "stop-now") process.emit("SIGINT");
              const word = /^secret:(\w+)$/.exec(line)?.[1];
              return word === undefined
                ? []
                : [
                    {
                      kind: "credential-secret" as const,
                      excerpt: word,
                      span: { startLine: index + 1, endLine: index + 1 },
                      confidence: "high" as const,
                      detectorVersion: "oss@fixture",
                    },
                  ];
            }),
          }),
      };
    },
  };
});

vi.mock("./preflight.js", () => ({
  runPreflight: () => Promise.resolve({ issues: [], notes: [], hints: [] }),
}));

vi.mock("./viewer-template.js", () => ({
  loadHtmlTemplate: () =>
    Promise.resolve("<!doctype html><script>__REPORT_JSON__</script>"),
}));

const roots: string[] = [];

afterEach(async () => {
  detectorBuilds.count = 0;
  for (const dir of roots.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

const git = (cwd: string, args: readonly string[]): void => {
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- test fixture setup: git resolves via PATH like in production
  execFileSync("git", ["-c", "init.defaultBranch=main", ...args], {
    cwd,
    env: { PATH: process.env.PATH, HOME: process.env.HOME },
    stdio: ["ignore", "pipe", "pipe"],
  });
};

interface Fixture {
  readonly root: string;
  readonly repo: string;
  /** Writes (or rewrites) a tracked file. */
  readonly put: (rel: string, text: string) => Promise<void>;
}

const makeRepo = async (
  files: Readonly<Record<string, string>>,
): Promise<Fixture> => {
  const root = await mkdtemp(join(tmpdir(), "codescan-baseline-scan-"));
  roots.push(root);
  const repo = join(root, "repo");
  await mkdir(repo, { recursive: true });
  historyPath.value = join(root, ".home", ".code-scanner", "history.db");
  git(repo, ["init", "-q"]);
  const put = async (rel: string, text: string): Promise<void> => {
    const abs = join(repo, rel);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, text, "utf8");
    git(repo, ["add", rel]);
  };
  for (const [rel, text] of Object.entries(files)) {
    await put(rel, text);
  }
  return { root, repo, put };
};

const ioOf = (
  env: NodeJS.ProcessEnv,
): Io & { stdout: string[]; stderr: string[] } => {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return {
    out: (chunk) => stdout.push(chunk),
    err: (chunk) => stderr.push(chunk),
    env,
    isTty: false,
    stdout,
    stderr,
  };
};

let runCounter = 0;

const scan = async (
  fixture: Fixture,
  extra: Partial<ScanArgs> & {
    noFail?: boolean;
    reveal?: boolean;
    maskEdge?: 0 | 1 | 2;
    /** The baseline secret of the environment; undefined leaves it unset. */
    key?: string | undefined;
  } = {},
): Promise<{
  readonly code: number;
  readonly out: string;
  readonly err: string;
  readonly outDir: string;
}> => {
  runCounter += 1;
  const outDir = join(fixture.root, `out-${runCounter}`);
  const { noFail, reveal, maskEdge, key: keyArg, ...rest } = extra;
  const key = "key" in extra ? keyArg : TEST_KEY;
  const io = ioOf({
    PATH: process.env.PATH,
    ...(key === undefined ? {} : { CODESCAN_BASELINE_KEY: key }),
  });
  const code = await runScanCommand(
    {
      command: "scan",
      target: fixture.repo,
      flags: {
        out: outDir,
        noCache: true,
        streams: ["oss"],
        ...(noFail === true ? { noFail } : {}),
        ...(reveal === true ? { reveal } : {}),
        ...(maskEdge === undefined ? {} : { maskEdge }),
      },
      ...rest,
    },
    io,
  );
  const result = {
    code,
    out: io.stdout.join(""),
    err: io.stderr.join(""),
    outDir,
  };
  // Every run of this file checks the secret never reaches the terminal.
  const secret = key?.trim();
  if (secret !== undefined && secret !== "") {
    expect(result.out).not.toContain(secret);
    expect(result.err).not.toContain(secret);
  }
  return result;
};

const TWO = {
  "a.txt": "secret:al_alpha_value_01\n",
  "b.txt": "secret:be_beta_value_02\n",
} as const;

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
        const findings = JSON.parse(
          await readFile(join(outDir, "findings.json"), "utf8"),
        ) as { findings: readonly { id: string }[] };
        const summary = JSON.parse(
          await readFile(join(outDir, "summary.json"), "utf8"),
        ) as { counts: unknown };
        return { findings: findings.findings, counts: summary.counts };
      };
      const before = await reportOf(first.outDir);
      const after = await reportOf(second.outDir);
      expect(after.findings).toHaveLength(2);
      expect(after.findings).toEqual(before.findings);
      expect(after.counts).toEqual(before.counts);
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it(
    "writes only sorted keyed hashes with mode 0600 and no finding text",
    async () => {
      const fixture = await makeRepo(TWO);
      const base = join(fixture.root, "base.json");
      await scan(fixture, { writeBaselinePath: base });

      const text = await readFile(base, "utf8");
      const parsed = JSON.parse(text) as { version: number; keys: string[] };
      expect(parsed.version).toBe(2);
      expect(parsed.keys).toHaveLength(2);
      expect(parsed.keys).toEqual([...parsed.keys].sort());
      for (const key of parsed.keys) expect(key).toMatch(/^[0-9a-f]{64}$/);
      expect(text).not.toContain("alpha");
      expect(text).not.toContain("value");
      expect(text).not.toContain("a.txt");
      expect((await stat(base)).mode & 0o777).toBe(0o600);
    },
    REAL_SCAN_TIMEOUT_MS,
  );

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

  it(
    "does not let one accepted finding hide a new value with the same mask",
    async () => {
      const fixture = await makeRepo({ "a.txt": "secret:al_alpha_value_01\n" });
      const base = join(fixture.root, "base.json");
      await scan(fixture, { writeBaselinePath: base });
      // Same kind, path and mask ("al…01 [17]"): a second finding, not a repeat.
      await fixture.put(
        "a.txt",
        "secret:al_alpha_value_01\nsecret:al_bravo_value_01\n",
      );

      const result = await scan(fixture, { baselinePath: base });
      expect(result.code).toBe(1);
      expect(result.out).toContain("2 findings in 1 file");
      expect(result.out).toContain("1 finding suppressed by baseline");
    },
    REAL_SCAN_TIMEOUT_MS,
  );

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

  it(
    "records repeated keys for findings that share a mask and reads them back",
    async () => {
      const fixture = await makeRepo({
        "a.txt": "secret:al_alpha_value_01\nsecret:al_bravo_value_01\n",
      });
      const base = join(fixture.root, "base.json");
      await scan(fixture, { writeBaselinePath: base });
      const keys = (
        JSON.parse(await readFile(base, "utf8")) as { keys: string[] }
      ).keys;
      expect(keys).toHaveLength(2);
      expect(keys[0]).toBe(keys[1]);

      const result = await scan(fixture, { baselinePath: base });
      expect(result.code).toBe(0);
      expect(result.out).toContain("2 findings suppressed by baseline");
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it(
    "warns when the baseline file sits inside the scanned tree",
    async () => {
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
    },
    REAL_SCAN_TIMEOUT_MS,
  );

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

  it(
    "records the full key set of the run when both flags are given",
    async () => {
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
      const keys = (
        JSON.parse(await readFile(next, "utf8")) as { keys: string[] }
      ).keys;
      expect(keys).toHaveLength(3);
      expect((await scan(fixture, { baselinePath: next })).code).toBe(0);
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it(
    "takes the same keys under --reveal and never hashes the raw value",
    async () => {
      const fixture = await makeRepo(TWO);
      const masked = join(fixture.root, "masked.json");
      const revealed = join(fixture.root, "revealed.json");
      await scan(fixture, { writeBaselinePath: masked });
      await scan(fixture, { writeBaselinePath: revealed, reveal: true });
      expect(await readFile(revealed, "utf8")).toBe(
        await readFile(masked, "utf8"),
      );
      const result = await scan(fixture, {
        baselinePath: masked,
        reveal: true,
      });
      expect(result.code).toBe(0);
      expect(result.out).toContain("2 findings suppressed by baseline");
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it(
    "keeps the previous baseline when the scan stops before completing",
    async () => {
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
    },
    REAL_SCAN_TIMEOUT_MS,
  );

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
});

const findingsOf = async (
  outDir: string,
): Promise<
  readonly {
    kind: string;
    paths: readonly string[];
    excerpt: string;
  }[]
> =>
  (
    JSON.parse(await readFile(join(outDir, "findings.json"), "utf8")) as {
      findings: { kind: string; paths: string[]; excerpt: string }[];
    }
  ).findings;

const filesUnder = async (dir: string): Promise<readonly string[]> =>
  (await readdir(dir, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));

describe("scan --baseline: keyed hashes (CODESCAN_BASELINE_KEY)", () => {
  it(
    "records HMAC-SHA256(key, kind NUL path NUL masked excerpt) for every path",
    async () => {
      const fixture = await makeRepo(TWO);
      const base = join(fixture.root, "base.json");
      const run = await scan(fixture, { writeBaselinePath: base });
      const expected = (await findingsOf(run.outDir))
        .flatMap((finding) =>
          finding.paths.map((path) =>
            createHmac("sha256", TEST_KEY)
              .update([finding.kind, path, finding.excerpt].join("\0"))
              .digest("hex"),
          ),
        )
        .sort();
      const parsed = JSON.parse(await readFile(base, "utf8")) as {
        version: number;
        keys: string[];
      };
      expect(expected).toHaveLength(2);
      expect(parsed).toEqual({ version: 2, keys: expected });
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it(
    "gives other files for other keys, and neither key suppresses the other",
    async () => {
      const fixture = await makeRepo(TWO);
      const withA = join(fixture.root, "a.json");
      const withB = join(fixture.root, "b.json");
      await scan(fixture, { writeBaselinePath: withA, key: TEST_KEY });
      await scan(fixture, { writeBaselinePath: withB, key: OTHER_KEY });
      const keysA = (
        JSON.parse(await readFile(withA, "utf8")) as { keys: string[] }
      ).keys;
      const keysB = (
        JSON.parse(await readFile(withB, "utf8")) as { keys: string[] }
      ).keys;
      expect(keysA).toHaveLength(2);
      expect(keysA.filter((key) => keysB.includes(key))).toEqual([]);

      // A wrong key is the same as an empty intersection: nothing is
      // suppressed and the findings stay open (exit 1), not an error.
      const wrong = await scan(fixture, {
        baselinePath: withA,
        key: OTHER_KEY,
      });
      expect(wrong.code).toBe(1);
      expect(wrong.out).toContain("0 findings suppressed by baseline");
      const right = await scan(fixture, { baselinePath: withA, key: TEST_KEY });
      expect(right.code).toBe(0);
      expect(right.out).toContain("2 findings suppressed by baseline");
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it(
    "ignores whitespace around the key",
    async () => {
      const fixture = await makeRepo(TWO);
      const base = join(fixture.root, "base.json");
      await scan(fixture, { writeBaselinePath: base, key: `${TEST_KEY}\n` });
      const result = await scan(fixture, {
        baselinePath: base,
        key: ` ${TEST_KEY}`,
      });
      expect(result.code).toBe(0);
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it.each([
    ["is not set", undefined],
    ["is empty", ""],
    ["is only whitespace", "                    \n\t"],
    ["is 15 characters", "abc".repeat(5)],
    [
      "is 16 characters, but 12 once the padding is trimmed",
      "  abcdabcdabcd  ",
    ],
  ])(
    "exits 2 before any detector starts when the key %s",
    async (_, key) => {
      const fixture = await makeRepo(TWO);
      const base = join(fixture.root, "base.json");
      await scan(fixture, { writeBaselinePath: base });
      detectorBuilds.count = 0;

      for (const flags of [
        { baselinePath: base },
        { writeBaselinePath: join(fixture.root, "new.json") },
      ]) {
        const result = await scan(fixture, { ...flags, key });
        expect(result.code).toBe(2);
        expect(result.err).toContain("CODESCAN_BASELINE_KEY");
        expect(result.err).toContain("at least 16 characters");
        expect(result.err).toContain("openssl rand -hex 32");
        expect(result.out).toBe("");
      }
      expect(detectorBuilds.count).toBe(0);
      await expect(stat(join(fixture.root, "new.json"))).rejects.toThrow();
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it(
    "accepts a key of exactly 16 characters",
    async () => {
      const fixture = await makeRepo(TWO);
      const base = join(fixture.root, "base.json");
      const key = "abcd".repeat(4);
      expect(key).toHaveLength(16);
      const written = await scan(fixture, { writeBaselinePath: base, key });
      expect(written.code).toBe(1);
      const read = await scan(fixture, { baselinePath: base, key });
      expect(read.code).toBe(0);
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it.each([
    ["no key", undefined],
    ["a short key", "abc"],
  ])(
    "opens no history before it rejects %s or a version 1 file",
    async (_, key) => {
      const fixture = await makeRepo(TWO);
      const old = join(fixture.root, "old.json");
      await writeFile(old, JSON.stringify({ version: 1, keys: [] }));
      const home = dirname(historyPath.value);

      const keyed = await scan(fixture, { baselinePath: old, key });
      const unkeyed = await scan(fixture, { baselinePath: old });
      expect([keyed.code, unkeyed.code]).toEqual([2, 2]);
      // The central history (database and lease) is created by the open.
      await expect(stat(home)).rejects.toThrow();
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it(
    "warns once, without changing the exit code, when no baseline key matched",
    async () => {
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
      expect((await scan(fixture, { baselinePath: base })).err).not.toContain(
        "baseline keys matched",
      );
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it(
    "does not warn about the key for an empty baseline, a clean scan or a partial match",
    async () => {
      const fixture = await makeRepo(TWO);
      const empty = join(fixture.root, "empty.json");
      await writeFile(empty, JSON.stringify({ version: 2, keys: [] }));
      expect((await scan(fixture, { baselinePath: empty })).err).not.toContain(
        "baseline keys matched",
      );

      const base = join(fixture.root, "base.json");
      await scan(fixture, { writeBaselinePath: base });
      await fixture.put("a.txt", "secret:ot_other_value_04\n");
      const partial = await scan(fixture, { baselinePath: base });
      expect(partial.err).not.toContain("baseline keys matched");

      const clean = await makeRepo({ "a.txt": "nothing\n" });
      const withKeys = join(clean.root, "keys.json");
      await writeFile(
        withKeys,
        JSON.stringify({ version: 2, keys: ["a".repeat(64)] }),
      );
      const none = await scan(clean, { baselinePath: withKeys });
      expect(none.code).toBe(0);
      expect(none.err).not.toContain("baseline keys matched");
    },
    REAL_SCAN_TIMEOUT_MS,
  );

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

  it(
    "exits 2 for a version 1 (unkeyed) file before scanning, with the migration hint",
    async () => {
      const fixture = await makeRepo(TWO);
      const base = join(fixture.root, "old.json");
      await writeFile(
        base,
        JSON.stringify({ version: 1, keys: ["a".repeat(64)] }),
      );
      const result = await scan(fixture, { baselinePath: base });
      expect(result.code).toBe(2);
      expect(result.err).toContain("is version 1 (unkeyed sha256)");
      expect(result.err).toContain(
        "run once with --write-baseline only (without --baseline)",
      );
      expect(result.err).toContain("CODESCAN_BASELINE_KEY");
      expect(detectorBuilds.count).toBe(0);
    },
    REAL_SCAN_TIMEOUT_MS,
  );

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

  it(
    "keeps the key out of the reports, the history (with -wal/-shm) and the baseline file",
    async () => {
      const fixture = await makeRepo(TWO);
      const base = join(fixture.root, "base.json");
      const next = join(fixture.root, "next.json");
      const first = await scan(fixture, { writeBaselinePath: base });
      const second = await scan(fixture, {
        baselinePath: base,
        writeBaselinePath: next,
      });
      const groups = {
        baseline: { files: [base, next], known: '"version":2' },
        reports: {
          files: [
            ...(await filesUnder(first.outDir)),
            ...(await filesUnder(second.outDir)),
          ],
          known: "credential-secret",
        },
        history: {
          files: await filesUnder(dirname(historyPath.value)),
          known: "a.txt",
        },
      };
      expect(groups.history.files.length).toBeGreaterThan(0);
      for (const [name, { files, known }] of Object.entries(groups)) {
        const bytes = await Promise.all(files.map((file) => readFile(file)));
        // Positive control: the searched bytes do hold a known string, so a
        // search that finds nothing is not a search over empty files.
        expect(
          bytes.some((buffer) => buffer.includes(known)),
          `${name} holds ${known}`,
        ).toBe(true);
        for (const [index, buffer] of bytes.entries()) {
          expect(buffer.includes(TEST_KEY), files[index]).toBe(false);
        }
      }
    },
    REAL_SCAN_TIMEOUT_MS,
  );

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
});

describe("scan --baseline: unusable file", () => {
  const unusable = async (
    prepare: (fixture: Fixture, path: string) => Promise<void>,
  ): Promise<{ code: number; err: string; out: string }> => {
    const fixture = await makeRepo(TWO);
    const path = join(fixture.root, "base.json");
    await prepare(fixture, path);
    return scan(fixture, { baselinePath: path });
  };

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

  it("exits 2 for a file above 4 MiB", async () => {
    const result = await unusable((_, path) =>
      writeFile(path, MARKER.padEnd(4 * 1024 * 1024 + 1, "x")),
    );
    expect(result.code).toBe(2);
    expect(result.err).not.toContain(MARKER);
  });

  it("exits 2 for garbage and does not print the file content", async () => {
    const result = await unusable((_, path) =>
      writeFile(path, `${MARKER} {not json`),
    );
    expect(result.code).toBe(2);
    expect(result.err).not.toContain(MARKER);
    expect(result.out).not.toContain(MARKER);
  });
});

describe("scan --baseline: excerpt mask width", () => {
  const NOTE = "--mask-edge";

  it(
    "keys follow the width: the same width suppresses, another one does not",
    async () => {
      const fixture = await makeRepo(TWO);
      const base = join(fixture.root, "base0.json");
      expect(
        (await scan(fixture, { writeBaselinePath: base, maskEdge: 0 })).code,
      ).toBe(1);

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

      // A baseline written at the default width does not match width 0 ...
      const base2 = join(fixture.root, "base2.json");
      await scan(fixture, { writeBaselinePath: base2 });
      const mismatch = await scan(fixture, {
        baselinePath: base2,
        maskEdge: 0,
      });
      expect(mismatch.code).toBe(1);
      expect(mismatch.err).toContain("warning: 0 of 2 baseline keys matched");
      expect(mismatch.err).toContain(`${NOTE} 0`);
      // ... and the baseline of width 0 does not match the default width.
      const back = await scan(fixture, { baselinePath: base });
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
      for (const maskEdge of [0, 1] as const) {
        const base = join(fixture.root, `reveal-${maskEdge}.json`);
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
      }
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
      const lines = wrong.err
        .split("\n")
        .filter((line) => /^(warning|note):/.test(line));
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
      const base2 = join(fixture.root, "base2.json");
      await fixture.put("a.txt", "secret:al_alpha_value_01\n");
      await scan(fixture, { writeBaselinePath: base2 });
      await fixture.put("a.txt", "secret:zz_omega_value_99\n");
      expect((await scan(fixture, { baselinePath: base2 })).code).toBe(1);

      // Another length: the key differs at every width.
      await fixture.put("a.txt", "secret:al_alpha_value_0123456\n");
      const longer = await scan(fixture, { baselinePath: base, maskEdge: 0 });
      expect(longer.code).toBe(1);
    },
    REAL_SCAN_TIMEOUT_MS,
  );
});

describe("scan --mask-edge: report artifacts", () => {
  const VALUE = "al_alpha_value_01";
  const ONE = { "a.txt": `secret:${VALUE}\n` } as const;

  const artifacts = async (outDir: string): Promise<Record<string, string>> =>
    Object.fromEntries(
      await Promise.all(
        [
          "findings.json",
          "summary.json",
          "remediation-plan.md",
          "fix-request.md",
          "findings.sarif",
          "index.html",
        ].map(
          async (name) =>
            [name, await readFile(join(outDir, name), "utf8")] as const,
        ),
      ),
    );

  it(
    "writes '… [N]' and no character of the value anywhere at width 0",
    async () => {
      const fixture = await makeRepo(ONE);
      const result = await scan(fixture, { maskEdge: 0 });
      expect(result.code).toBe(1);
      const docs = await artifacts(result.outDir);
      expect((await findingsOf(result.outDir))[0]?.excerpt).toBe("… [17]");
      for (const [name, text] of Object.entries(docs)) {
        expect(text, name).not.toContain(VALUE);
        expect(text, name).not.toContain("al_");
        expect(text, name).not.toContain("al…");
      }
      expect(docs["remediation-plan.md"]).toContain("… [17]");
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it(
    "keeps the default report and keeps width 1 between the two",
    async () => {
      const fixture = await makeRepo(ONE);
      const byDefault = await scan(fixture);
      expect((await findingsOf(byDefault.outDir))[0]?.excerpt).toBe(
        "al…01 [17]",
      );
      const explicit = await scan(fixture, { maskEdge: 2 });
      const one = await scan(fixture, { maskEdge: 1 });
      expect((await findingsOf(one.outDir))[0]?.excerpt).toBe("a…1 [17]");
      // An explicit default is the default: every artifact is identical
      // apart from the run's own clock readings.
      const a = await artifacts(byDefault.outDir);
      const b = await artifacts(explicit.outDir);
      for (const name of [
        "findings.json",
        "remediation-plan.md",
        "fix-request.md",
        "findings.sarif",
      ]) {
        expect(b[name], name).toBe(a[name]);
      }
      const clock = new Set(["generatedAt", "durationMs", "timings"]);
      const summaryOf = (text: string | undefined): unknown =>
        Object.fromEntries(
          Object.entries(
            JSON.parse(text ?? "{}") as Record<string, unknown>,
          ).filter(([key]) => !clock.has(key)),
        );
      expect(summaryOf(b["summary.json"])).toEqual(
        summaryOf(a["summary.json"]),
      );
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it(
    "re-masks the raw --reveal value at the width in the plan, the fix request and SARIF",
    async () => {
      const fixture = await makeRepo(ONE);
      const revealed = await scan(fixture, { reveal: true, maskEdge: 0 });
      const docs = await artifacts(revealed.outDir);
      // findings.json keeps the raw value under --reveal ...
      expect((await findingsOf(revealed.outDir))[0]?.excerpt).toBe(VALUE);
      // ... the artifacts that may leave the perimeter never do.
      for (const name of [
        "remediation-plan.md",
        "fix-request.md",
        "findings.sarif",
      ]) {
        expect(docs[name], name).not.toContain(VALUE);
        expect(docs[name], name).not.toContain("al_");
        expect(docs[name], name).toContain("… [17]");
      }
      const wide = await scan(fixture, { reveal: true });
      const wideDocs = await artifacts(wide.outDir);
      for (const name of [
        "remediation-plan.md",
        "fix-request.md",
        "findings.sarif",
      ]) {
        expect(wideDocs[name], name).toContain("al…01 [17]");
      }
    },
    REAL_SCAN_TIMEOUT_MS,
  );
});
