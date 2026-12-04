import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { planCorpus } from "./corpus-plan.js";
import {
  generateCorpus,
  GENERATOR_VERSION,
  listTreeFiles,
  main,
  parseArgs,
} from "./generate.js";

const readLabels = async (
  labelsPath: string,
): Promise<readonly Record<string, string>[]> =>
  (await readFile(labelsPath, "utf8"))
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as Record<string, string>);

describe("planCorpus", () => {
  it("meets the default quotas (80 sensitive / 80 clean / 20 borderline)", () => {
    const files = planCorpus(180, 2301);
    expect(files).toHaveLength(180);
    const buckets = files.map((file) => file.bucket);
    expect(buckets.filter((bucket) => bucket === "sensitive")).toHaveLength(80);
    expect(buckets.filter((bucket) => bucket === "clean")).toHaveLength(80);
    expect(buckets.filter((bucket) => bucket === "borderline")).toHaveLength(
      20,
    );
    const categories = files
      .filter((file) => file.bucket === "sensitive")
      .map((file) => file.category);
    expect(categories.filter((c) => c === "credentials")).toHaveLength(26);
    expect(categories.filter((c) => c === "personal")).toHaveLength(18);
    expect(categories.filter((c) => c === "corporate")).toHaveLength(14);
    expect(categories.filter((c) => c === "marker")).toHaveLength(12);
    expect(categories.filter((c) => c === "internal-domain")).toHaveLength(10);
  });

  it("spreads files evenly across the six languages", () => {
    const files = planCorpus(180, 2301);
    for (const language of ["ts", "py", "go", "sh", "yaml", "tf"]) {
      expect(files.filter((file) => file.language === language)).toHaveLength(
        30,
      );
    }
  });

  it("is deterministic and keeps every file unique and small", () => {
    const first = planCorpus(180, 2301);
    const second = planCorpus(180, 2301);
    expect(second.map((file) => file.content)).toEqual(
      first.map((file) => file.content),
    );
    expect(new Set(first.map((file) => file.content)).size).toBe(180);
    for (const file of first) {
      expect(Buffer.byteLength(file.content, "utf8")).toBeLessThan(8192);
    }
  });
});

describe("generateCorpus", { timeout: 30_000 }, () => {
  it("writes identical trees for one seed and keeps labels out of the tree", async () => {
    const parent = await mkdtemp(join(tmpdir(), "corpus-determinism-"));
    const first = join(parent, "a");
    const second = join(parent, "b");
    try {
      const a = await generateCorpus({ outDir: first, seed: 7, count: 30 });
      const b = await generateCorpus({ outDir: second, seed: 7, count: 30 });
      expect(await listTreeFiles(a.repoDir)).toEqual(
        await listTreeFiles(b.repoDir),
      );
      expect(await readLabels(a.labelsPath)).toEqual(
        await readLabels(b.labelsPath),
      );

      // Labels live next to the tree, never inside the scanned tree.
      expect(a.labelsPath.startsWith(a.repoDir)).toBe(false);
      const tree = await listTreeFiles(a.repoDir);
      expect(tree).toHaveLength(30);
      expect(tree.some((path) => path.includes("labels"))).toBe(false);
      expect(tree.some((path) => path.startsWith("oss/"))).toBe(false);
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });
});

describe("corpus regeneration", { timeout: 30_000 }, () => {
  it("rejects occupied output without modifying its committed tree or labels", async () => {
    const outDir = await mkdtemp(join(tmpdir(), "corpus-occupied-"));
    try {
      const initial = await generateCorpus({ outDir, seed: 7, count: 30 });
      const labels = await readFile(initial.labelsPath, "utf8");
      const tree = await listTreeFiles(initial.repoDir);
      await expect(
        generateCorpus({ outDir, seed: 8, count: 10 }),
      ).rejects.toThrow(/occupied/);
      expect(await readFile(initial.labelsPath, "utf8")).toBe(labels);
      expect(await listTreeFiles(initial.repoDir)).toEqual(tree);
    } finally {
      await rm(outDir, { recursive: true, force: true });
    }
  });
});

describe("generate CLI", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    process.exitCode = undefined;
  });

  it("applies defaults and reads --out/--seed/--count", () => {
    expect(parseArgs(["--out", "x"])).toEqual({
      outDir: "x",
      seed: 2301,
      count: 180,
    });
    expect(parseArgs(["--count", "12", "--seed", "5", "--out", "y"])).toEqual({
      outDir: "y",
      seed: 5,
      count: 12,
    });
  });

  it.each([
    [[], /--out <dir> is required/],
    [["--out", "x", "--seed", "1.5"], /positive integers/],
    [["--out", "x", "--count", "0"], /positive integers/],
    [["--out", "x", "--count", "abc"], /positive integers/],
  ])("rejects invalid arguments %j", (argv, message) => {
    expect(() => parseArgs(argv)).toThrow(message);
  });

  it(
    "prints a manifest for a generated corpus",
    { timeout: 30_000 },
    async () => {
      const parent = await mkdtemp(join(tmpdir(), "corpus-cli-"));
      const write = vi.spyOn(process.stdout, "write").mockReturnValue(true);
      try {
        await main([
          "--out",
          join(parent, "out"),
          "--seed",
          "3",
          "--count",
          "30",
        ]);
        const manifest = JSON.parse(String(write.mock.calls[0]?.[0])) as Record<
          string,
          unknown
        >;
        expect(manifest).toMatchObject({
          generator: GENERATOR_VERSION,
          seed: 3,
          files: 30,
        });
        expect(String(manifest.commitSha)).toMatch(/^[0-9a-f]{40}$/);
        expect(process.exitCode).toBeUndefined();
      } finally {
        await rm(parent, { recursive: true, force: true });
      }
    },
  );

  it(
    "creates a temporary directory for the {tmp} placeholder",
    { timeout: 30_000 },
    async () => {
      const parent = await mkdtemp(join(tmpdir(), "corpus-cli-tmp-"));
      vi.stubEnv("TMPDIR", parent);
      const write = vi.spyOn(process.stdout, "write").mockReturnValue(true);
      try {
        await main(["--out", "{tmp}", "--count", "30"]);
        const manifest = JSON.parse(String(write.mock.calls[0]?.[0])) as {
          repoDir: string;
        };
        expect(await realpath(manifest.repoDir)).toContain(
          await realpath(parent),
        );
      } finally {
        await rm(parent, { recursive: true, force: true });
      }
    },
  );

  it(
    "reports a generation failure and sets a failing exit code",
    { timeout: 30_000 },
    async () => {
      const outDir = await mkdtemp(join(tmpdir(), "corpus-cli-fail-"));
      const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
      vi.spyOn(process.stdout, "write").mockReturnValue(true);
      try {
        await main(["--out", outDir, "--count", "30"]);
        await main(["--out", outDir, "--count", "30"]);
        expect(String(stderr.mock.calls[0]?.[0])).toMatch(
          /^generate failed: .*occupied/,
        );
        expect(process.exitCode).toBe(1);
      } finally {
        await rm(outDir, { recursive: true, force: true });
      }
    },
  );

  it(
    "runs on import when the entry script is generate.ts",
    { timeout: 30_000 },
    async () => {
      const parent = await mkdtemp(join(tmpdir(), "corpus-cli-entry-"));
      const savedArgv = process.argv;
      const write = vi.spyOn(process.stdout, "write").mockReturnValue(true);
      process.argv = [
        savedArgv[0] ?? "node",
        "/somewhere/generate.ts",
        "--out",
        join(parent, "out"),
        "--count",
        "30",
      ];
      try {
        vi.resetModules();
        await import("./generate.js");
        expect(String(write.mock.calls[0]?.[0])).toContain(GENERATOR_VERSION);
      } finally {
        process.argv = savedArgv;
        await rm(parent, { recursive: true, force: true });
      }
    },
  );
});
