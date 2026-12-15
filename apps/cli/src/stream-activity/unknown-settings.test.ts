// Settings this build does not know are refused before anything runs (spec
// cli-contract-config): exit 2, from an explicit --config, from the target
// repository's own file and on the command line.
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import type { Io } from "../exit-code/io.js";
import { main } from "../main.js";
import { forEachSequential } from "../test-utils/async-fixture/async-fixture.js";
import { createMutableArray, type MutableArray } from "../ui/lifecycle/mutable-collections.js";

const roots = createMutableArray<string>();

afterEach(async () => {
  vi.unstubAllEnvs();
  await forEachSequential(roots.splice(0), async (dir) => {
    await rm(dir, { recursive: true, force: true });
  });
});

// A plain directory: the refusal comes before the target is looked at.
const makeTarget = async (): Promise<{ root: string; repo: string }> => {
  const root = await mkdtemp(join(tmpdir(), "codescan-unknown-"));
  roots.push(root);
  const repo = join(root, "repo");
  await mkdir(repo, { recursive: true });
  vi.stubEnv("HOME", join(root, "home"));
  return { root, repo };
};

const ioOf = (): Io & { readonly stderr: MutableArray<string> } => {
  const stderr = createMutableArray<string>();
  return {
    out: () => undefined,
    err: (chunk) => stderr.push(chunk),
    env: { PATH: process.env.PATH },
    isTty: false,
    stderr,
  };
};

const REFUSED = '"piGate": is not a known config key';

describe("unknown settings are refused", () => {
  caseStep0001();
  caseStep0002();
  caseStep0003();
});

function caseStep0001(): void {
  it.each([{ url: "http://127.0.0.1:8009" }, false])(
    "refuses a piGate section (%j) from --config",
    async (piGate) => {
      const { root, repo } = await makeTarget();
      const config = join(root, "operator.json");
      await writeFile(config, JSON.stringify({ piGate }), "utf8");
      const out = join(root, "report");
      const io = ioOf();

      const argv = ["scan", repo, "--config", config, "--out", out];

      expect(await main(argv, io)).toBe(2);
      expect(io.stderr.join("")).toContain(REFUSED);
      expect(await readdir(root)).not.toContain("report");
    },
  );
}

function caseStep0002(): void {
  it("refuses a piGate section in the target repository's own file", async () => {
    const { root, repo } = await makeTarget();
    await writeFile(
      join(repo, "code-scanner.config.json"),
      JSON.stringify({ piGate: { url: "http://127.0.0.1:8009" } }),
      "utf8",
    );
    const io = ioOf();

    const argv = ["scan", repo, "--out", join(root, "report")];

    expect(await main(argv, io)).toBe(2);
    expect(io.stderr.join("")).toContain(REFUSED);
    expect(await readdir(root)).not.toContain("report");
  });
}

function caseStep0003(): void {
  it.each([
    ["--pi-gate-url", "http://127.0.0.1:8009"],
    ["--pi-gate-threshold", "0.2"],
    ["--pi-gate-model", "m"],
    ["--no-pi-gate"],
  ])("refuses %s as an unknown flag", async (...flag) => {
    const { root, repo } = await makeTarget();
    const io = ioOf();
    const argv = ["scan", repo, "--out", join(root, "report"), ...flag];

    expect(await main(argv, io)).toBe(2);
    expect(io.stderr.join("")).toContain(`Unknown option '${flag[0]}'`);
  });
}
