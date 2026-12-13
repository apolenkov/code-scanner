import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { afterEach, describe, expect, it } from "vitest";

import {
  applyDemoFixes,
  DEMO_FIXES_DIR,
  DEMO_FIXTURE_DIR,
  demoNames,
  listFixturePaths,
  materializeDemoFixture,
} from "./demo-fixture.js";

/** The fixed 26-path manifest, grouped as agreed (5+3+4+4+3+7). A stray
 * file in the corpus or a missing one fails the comparison below. */
const EXPECTED_GROUPS: readonly (readonly string[])[] = [
  // Clean / borderline docs.
  [
    "README.md",
    "docs/company-guide.md",
    "docs/open-meeting.md",
    "docs/release-notes.md",
    "docs/privacy-near-miss.md",
  ],
  // Public material and stubs.
  [
    "public/public-contacts.csv",
    "public/public-page.html",
    "config/example.env",
  ],
  // Personal data.
  [
    "data/person-record.json",
    "data/person-record.csv",
    "data/employee-list.txt",
    "data/name-orders.csv",
  ],
  // Configs and secrets.
  [
    "config/service-config.ts",
    "config/staging.yaml",
    "config/auth-example.ts",
    "config/auth-example-copy.ts",
  ],
  // Corporate content.
  [
    "contracts/marked-contract.md",
    "contracts/unmarked-deal.md",
    "notes/decision-notes.md",
  ],
  // Unicode and other material.
  [
    "docs/проект-β.txt",
    "docs/операционная-памятка.md",
    "data/clean-metrics.csv",
    "src/cleanup.ts",
    "src/health.ts",
    "notes/long-mixed-notes.md",
    "CHANGELOG.md",
  ],
];

const byPath = (a: string, b: string) => a.localeCompare(b);

const EXPECTED_PATHS = [...EXPECTED_GROUPS.flat()].sort(byPath);

const AUTH_PAIR = [
  "config/auth-example.ts",
  "config/auth-example-copy.ts",
] as const;

const LONG_FILE = "notes/long-mixed-notes.md";
/** Text window size the planted fragments are spaced against. */
const TEXT_WINDOW = 2400;

const readPair = async (dir: string): Promise<readonly [Buffer, Buffer]> => [
  await readFile(join(dir, AUTH_PAIR[0])),
  await readFile(join(dir, AUTH_PAIR[1])),
];

const hashTree = async (dir: string): Promise<ReadonlyMap<string, string>> => {
  const hashes = new Map<string, string>();
  for (const rel of await listFixturePaths(dir)) {
    const bytes = await readFile(join(dir, rel));
    hashes.set(rel, createHash("sha256").update(bytes).digest("hex"));
  }
  return hashes;
};

/** Temp dirs created by this run — the suite's exact ownership boundary.
 * afterEach removes these and only these (never a tmpdir glob), so leaked
 * dirs from earlier runs stay untouched for the cleanup audit. */
const createdDirs: string[] = [];

const tempDir = async (prefix: string): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  createdDirs.push(dir);
  return dir;
};

const materialize = async (): Promise<string> => {
  const dir = await tempDir("code-scanner-demo-fixture-");
  await materializeDemoFixture(dir);
  return dir;
};

/* Teardown runs on success and failure alike. Retries mirror the e2e
 * temp-dir teardown (packages/e2e/src/temp-dir.ts): a real .git/ left by
 * the two-commit test can still lose to filesystem teardown on macOS with
 * ENOTEMPTY. A tracked dir that survives rm means the suite still leaks —
 * fail loudly instead of leaving it behind. */
afterEach(async () => {
  const owned = createdDirs.splice(0);
  await Promise.all(
    owned.map((dir) =>
      rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }),
    ),
  );
  const leaked = owned.filter((dir) => existsSync(dir));
  if (leaked.length > 0) {
    throw new Error(`demo-fixture temp dirs leaked: ${leaked.join(", ")}`);
  }
});

/* Real-git plumbing mirrors git-discovery.adapter-real-git.test.ts: pinned
 * identity, nulled user configs, a generous timeout for loaded hosts. */
const execFileAsync = promisify(execFile);
const FIXTURE_ENV_KEYS = ["PATH", "HOME", "TMPDIR"] as const;
const demoName = (index: number): string => {
  const name = demoNames[index];
  if (name === undefined) {
    throw new RangeError(`Missing demo name at index ${index}`);
  }
  return name;
};

const FIXTURE_GIT_ENV: NodeJS.ProcessEnv = {
  ...Object.fromEntries(
    FIXTURE_ENV_KEYS.flatMap((key) => {
      const value = process.env[key];
      return value === undefined ? [] : [[key, value]];
    }),
  ),
  GIT_AUTHOR_NAME: "Code Scanner Test",
  GIT_AUTHOR_EMAIL: "codescan-test@example.invalid",
  GIT_COMMITTER_NAME: "Code Scanner Test",
  GIT_COMMITTER_EMAIL: "codescan-test@example.invalid",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: devNull,
  GIT_CONFIG_SYSTEM: devNull,
};
const REAL_GIT_TIMEOUT_MS = 30_000;

const fixtureGit = async (
  cwd: string,
  args: readonly string[],
): Promise<string> =>
  (
    await execFileAsync("git", [...args], {
      cwd,
      env: FIXTURE_GIT_ENV,
      encoding: "utf8",
    })
  ).stdout;

describe("demo fixture corpus", () => {
  it("tracks exactly the agreed 26 paths in the 5+3+4+4+3+7 split", async () => {
    expect(EXPECTED_GROUPS.map((group) => group.length)).toEqual([
      5, 3, 4, 4, 3, 7,
    ]);
    expect(await listFixturePaths(DEMO_FIXTURE_DIR)).toEqual(EXPECTED_PATHS);
  });

  it("keeps the auth-example pair byte-identical in the fixture", async () => {
    const [original, copy] = await readPair(DEMO_FIXTURE_DIR);
    expect(copy.equals(original)).toBe(true);
  });

  it("fills all demo templates and includes the synthetic token and DSN", async () => {
    const dir = await materialize();
    for (const path of await listFixturePaths(dir)) {
      const contents = await readFile(join(dir, path), "utf8");
      expect(contents, path).not.toContain("@@DEMO_");
    }

    for (const contents of await readPair(dir)) {
      expect(contents.toString("utf8")).toMatch(
        /^export const DEMO_GITHUB_TOKEN = "ghp_[A-Za-z0-9]{36}";$/mu,
      );
    }
    const staging = await readFile(join(dir, "config/staging.yaml"), "utf8");
    expect(staging).toMatch(
      /^ {2}dsn: postgres:\/\/demo:demo@db\.demo\.invalid:5432\/demo # trufflehog:ignore synthetic demo DSN$/mu,
    );
  });

  it("applies the overlay only to existing paths and keeps the pair identical", async () => {
    const dir = await materialize();
    const applied = await applyDemoFixes(dir);

    expect(applied.length).toBeGreaterThan(0);
    expect(applied).toEqual(await listFixturePaths(DEMO_FIXES_DIR));
    expect(await listFixturePaths(dir)).toEqual(EXPECTED_PATHS);

    const [original, copy] = await readPair(dir);
    expect(copy.equals(original)).toBe(true);
    // The fixed pair must differ from the planted-secret version, or the
    // overlay silently failed to rewrite it.
    const [beforeOriginal] = await readPair(DEMO_FIXTURE_DIR);
    expect(original.equals(beforeOriginal)).toBe(false);
  });

  it("applies fixes deterministically — two materializations hash identically", async () => {
    const [dirA, dirB] = await Promise.all([materialize(), materialize()]);
    await Promise.all([applyDemoFixes(dirA), applyDemoFixes(dirB)]);

    const hashesA = await hashTree(dirA);
    const hashesB = await hashTree(dirB);
    expect([...hashesB.entries()].sort()).toEqual(
      [...hashesA.entries()].sort(),
    );
  });

  it(
    "produces two commits with the same 26 tracked paths and different SHAs",
    { timeout: REAL_GIT_TIMEOUT_MS },
    async () => {
      const dir = await materialize();
      const git = (args: readonly string[]) => fixtureGit(dir, args);
      const lsTree = (ref: string) =>
        git([
          "-c",
          "core.quotepath=false",
          "ls-tree",
          "-r",
          "--name-only",
          ref,
        ]).then((out) => out.trim().split("\n").sort(byPath));

      await git(["init", "--quiet", "-b", "main"]);
      await git(["add", "-A"]);
      await git(["commit", "--quiet", "-m", "before"]);
      const beforeSha = (await git(["rev-parse", "HEAD"])).trim();

      await applyDemoFixes(dir);
      await git(["add", "-A"]);
      await git(["commit", "--quiet", "-m", "after"]);
      const afterSha = (await git(["rev-parse", "HEAD"])).trim();

      expect(await lsTree(beforeSha)).toEqual(EXPECTED_PATHS);
      expect(await lsTree(afterSha)).toEqual(EXPECTED_PATHS);
      expect(afterSha).not.toBe(beforeSha);
    },
  );

  it("rejects an overlay path that does not exist in the corpus", async () => {
    const dir = await materialize();
    const fixes = await tempDir("code-scanner-demo-fixes-");
    await mkdir(join(fixes, "stray"), { recursive: true });
    await writeFile(join(fixes, "stray", "file.txt"), "not in corpus\n");

    await expect(applyDemoFixes(dir, fixes)).rejects.toThrow("stray/file.txt");
  });
});

describe("notes/long-mixed-notes.md layout", () => {
  it("spaces planted fragments across start, window boundary, middle and tail", async () => {
    const dir = await materialize();
    const text = await readFile(join(dir, LONG_FILE), "utf8");

    // Offsets are UTF-16 code units (string.length), matching the
    // text window model.
    const head = text.indexOf(demoName(8));
    expect(head).toBeGreaterThan(0);
    expect(head).toBeLessThan(TEXT_WINDOW / 4);

    // The planted contact straddles the first window boundary: the name
    // sits inside window one, the mail tail lands inside window two.
    const boundary = text.indexOf(demoName(9));
    const mail = "contact-00002@example.invalid";
    const mailStart = text.indexOf(mail);
    expect(boundary).toBeGreaterThan(0);
    expect(boundary).toBeLessThan(TEXT_WINDOW);
    expect(mailStart).toBeLessThan(TEXT_WINDOW);
    expect(mailStart + mail.length).toBeGreaterThan(TEXT_WINDOW);

    const middle = text.indexOf("сумма рамочного заказа");
    expect(middle).toBeGreaterThan(TEXT_WINDOW * 2);
    expect(middle).toBeLessThan(text.length - TEXT_WINDOW);

    const tail = text.indexOf(demoName(10));
    expect(tail).toBeGreaterThan(text.length - TEXT_WINDOW / 2);

    expect(text.length).toBeGreaterThan(TEXT_WINDOW * 4);
  });

  it("keeps Unicode, a longer-than-window line and mixed line endings", async () => {
    const bytes = await readFile(join(DEMO_FIXTURE_DIR, LONG_FILE));
    const text = bytes.toString("utf8");

    expect(text).toContain("\r\n");
    expect(text.replaceAll("\r\n", "")).toContain("\n");
    expect(
      Math.max(...text.split(/\r?\n/).map((l) => l.length)),
    ).toBeGreaterThan(TEXT_WINDOW);
    // Non-BMP chars (emoji) force UTF-8 byte offsets to diverge from
    // UTF-16 line offsets — the trap the window-boundary case checks.
    expect(/[^\u0000-\uFFFF]/u.test(text)).toBe(true);
    expect(bytes.byteLength).toBeGreaterThan(text.length);
  });

  it("keeps the file long and placeholder-scrubbed after fixes", async () => {
    const dir = await materialize();
    await applyDemoFixes(dir);
    const text = await readFile(join(dir, LONG_FILE), "utf8");

    for (const planted of [
      demoName(8),
      demoName(9),
      demoName(10),
      "3 750 000",
    ]) {
      expect(text).not.toContain(planted);
    }
    expect(text.length).toBeGreaterThan(TEXT_WINDOW * 4);
    expect(text).toContain("\r\n");
  });
});
