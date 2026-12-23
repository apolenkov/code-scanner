import type * as nodeFsPromises from "node:fs/promises";

import { describe, expect, it, vi } from "vitest";

import type { ScanArgs } from "../args/args.js";
import type { Io } from "../exit-code/io.js";
import { createMutableArray } from "../ui/lifecycle/mutable-collections.js";

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof nodeFsPromises>();
  return {
    ...actual,
    realpath: (path: string): Promise<string> =>
      path === "/repo/base"
        ? new Promise((resolve) => {
            setTimeout(() => {
              resolve(path);
            }, 25);
          })
        : Promise.resolve(path),
  };
});

const { warnBaselineInsideTree } = await import("./scan-baseline.js");

const collectErr = (): { readonly io: Io; readonly lines: readonly string[] } => {
  const lines = createMutableArray<string>();
  return {
    io: {
      out: () => undefined,
      err: (chunk) => {
        lines.push(chunk);
      },
      env: {},
      isTty: false,
    },
    lines,
  };
};

describe("warnBaselineInsideTree", () => {
  it("prints the baseline warning before the write-baseline warning", async () => {
    const { io, lines } = collectErr();
    const args: ScanArgs = {
      command: "scan",
      target: "/repo",
      flags: {},
      baselinePath: "/repo/base/base.json",
      writeBaselinePath: "/repo/write.json",
    };
    await warnBaselineInsideTree(args, io);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("/repo/base/base.json");
    expect(lines[1]).toContain("/repo/write.json");
  });
});
