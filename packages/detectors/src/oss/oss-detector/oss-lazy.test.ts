import type { DetectorInput } from "@codescan/core";
import { describe, expect, it } from "vitest";

import { createOssDetector } from "./oss.detector.js";

const input = (): DetectorInput => ({
  item: {
    path: "a.ts",
    absPath: "/repo/a.ts",
    sha256: "0".repeat(64),
    sizeBytes: 1,
    text: "x",
  },
  signal: new AbortController().signal,
});

const within = <T>(label: string, promise: Promise<T>): Promise<T> => {
  const timeout = new Promise<never>((_, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} hung`));
    }, 500);
    timer.unref();
  });
  return Promise.race([promise, timeout]);
};

describe("oss detector lazy FIO pool", () => {
  it("settles scans and close after a synchronous pool creation failure", async () => {
    const detector = createOssDetector({
      repoRoot: "/repo",
      trackedPaths: new Set<string>(),
      tools: ["fio"],
      workerCount: 1,
      createPool: () => {
        throw new Error("pool boom");
      },
    });
    await expect(within("scan1", detector.scan(input()))).rejects.toThrow("pool boom");
    await expect(within("scan2", detector.scan(input()))).rejects.toThrow("pool boom");
    await expect(within("close", detector.close())).resolves.toBeUndefined();
  });
});
