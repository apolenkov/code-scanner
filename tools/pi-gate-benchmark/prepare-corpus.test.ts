import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import type { OssFetchResult } from "./fetch-oss.js";
import { fetchOssPins } from "./fetch-oss.js";
import { parseArgs } from "./measure-options.js";
import { prepareCorpus } from "./prepare-corpus.js";

vi.mock("./fetch-oss.js", async (original) => ({
  ...(await original<typeof import("./fetch-oss.js")>()),
  fetchOssPins: vi.fn(),
}));
// Keep real generation, files and Git staging. Only install a real failing
// commit hook after the synthetic baseline commit to exercise OSS failure.
vi.mock("./generate.js", async (original) => {
  const actual = await original<typeof import("./generate.js")>();
  return {
    ...actual,
    generateCorpus: async (
      options: Parameters<typeof actual.generateCorpus>[0],
    ) => {
      const corpus = await actual.generateCorpus(options);
      const hook = join(corpus.repoDir, ".git/hooks/pre-commit");
      await writeFile(hook, "#!/bin/sh\nexit 1\n");
      await chmod(hook, 0o700);
      return corpus;
    },
  };
});

const syntheticOss: OssFetchResult = {
  pin: {
    repo: "synthetic/repo",
    commit: "synthetic",
    path: "example.ts",
    target: "ts/oss-synthetic.ts",
    language: "ts",
    license: "MIT",
    sha256: "synthetic",
    bytes: 9,
  },
  bytes: new TextEncoder().encode("synthetic"),
};

describe("OSS corpus preparation", { timeout: 30_000 }, () => {
  it("fails closed after files and staging succeed but the OSS commit fails", async () => {
    const dir = await mkdtemp(join(tmpdir(), "corpus-commit-fail-"));
    vi.mocked(fetchOssPins).mockResolvedValue([syntheticOss]);
    try {
      await expect(
        prepareCorpus(parseArgs(["--count", "6"], "/repo"), dir, "synthetic"),
      ).rejects.toThrow(/git failed/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  it("retains synthetic-only fallback for a fetch failure before mutation", async () => {
    const dir = await mkdtemp(join(tmpdir(), "corpus-fetch-fail-"));
    vi.mocked(fetchOssPins).mockRejectedValue(
      new Error("synthetic fetch failure"),
    );
    try {
      const result = await prepareCorpus(
        parseArgs(["--count", "6"], "/repo"),
        dir,
        "synthetic",
      );
      expect(result.ossIncluded).toBe(false);
      expect(result.labels).toHaveLength(6);
      expect(result.tracked).toHaveLength(6);
      expect(result.labels.map((row) => row.path).sort()).toEqual(
        [...result.tracked].sort(),
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
