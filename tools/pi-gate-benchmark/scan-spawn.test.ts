import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { gitOut, joinGatePath, run } from "./scan-spawn.js";

let dir = "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "scan-spawn-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const script = async (body: string): Promise<string> => {
  const path = join(dir, "child.mjs");
  await writeFile(path, body, "utf8");
  return path;
};

describe("joinGatePath", () => {
  it.each(["http://gate.test", "http://gate.test/", "http://gate.test/p"])(
    "keeps the base prefix and joins one slash (%s)",
    (base) => {
      const joined = joinGatePath(base, "/v1/models");
      expect(joined.startsWith(base.replace(/\/$/, ""))).toBe(true);
      expect(joined.endsWith("/v1/models")).toBe(true);
      expect(joined).not.toContain("//v1");
    },
  );
});

describe("run", () => {
  it("passes argv, cwd and env to the child without a shell", async () => {
    const out = join(dir, "seen.json");
    const path = await script(
      `import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(out)}, JSON.stringify({
  args: process.argv.slice(2),
  cwd: process.cwd(),
  marker: process.env.BENCH_MARKER,
}));`,
    );
    await run([path, "a b", "$(echo x)"], dir, { BENCH_MARKER: "1" });
    const seen = JSON.parse(await readFile(out, "utf8")) as {
      args: string[];
      marker: string;
    };
    expect(seen.args).toEqual(["a b", "$(echo x)"]);
    expect(seen.marker).toBe("1");
  });

  it("rejects with the exit code of a failing child", async () => {
    const path = await script("process.exit(3);");
    await expect(run([path], dir, {})).rejects.toThrow(
      "command exited with code 3",
    );
  });

  it("rejects with the signal that terminated the child", async () => {
    const path = await script('process.kill(process.pid, "SIGTERM");');
    await expect(run([path], dir, {})).rejects.toThrow(
      "command terminated by SIGTERM",
    );
  });

  it("rejects when the child cannot be spawned", async () => {
    await expect(run([], join(dir, "missing"), {})).rejects.toThrow();
  });
});

describe("gitOut", () => {
  it("returns trimmed stdout of a Git command", async () => {
    expect(await gitOut(["--version"], dir)).toMatch(/^git version /);
  });

  it("wraps a Git failure with its stderr", async () => {
    await expect(gitOut(["no-such-subcommand"], dir)).rejects.toThrow(
      /^git failed: .+/,
    );
  });
});
