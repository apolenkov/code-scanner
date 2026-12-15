import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, it } from "vitest";

import { splitStep0021 } from "./preflight-test/helper-1.fixture.js";
import { splitStep0043 } from "./preflight-test/helper-3.fixture.js";

describe("runPreflight", () => {
  it("probes a relative command from the config dir, not the target or launch dir", async () => {
    const root = await mkdtemp(join(tmpdir(), "codescan-preflight-"));
    try {
      const operator = join(root, "operator");
      const target = join(root, "target");
      await mkdir(operator);
      await mkdir(target);
      execFileSync("/usr/bin/git", ["init", "--quiet", target]);
      const marker = join(root, "marker");
      await splitStep0021(operator, target, marker);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  splitStep0043();
});
