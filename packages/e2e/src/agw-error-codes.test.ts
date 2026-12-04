// Guard: every AGW adapter error code must survive the core's diagnostics
// allowlist. A code missing there silently degrades to "detector-error" in
// summary.json and the cause is lost (spec detector-remote-agw "AGW error
// classification"). The adapter codes live in @codescan/detectors and the
// allowlist in @codescan/core — this package sees both.

import type { Detector, ScanConfig, ScanDeps } from "@codescan/core";
import { runScan } from "@codescan/core";
import { AGW_ERROR_CODES } from "@codescan/detectors";
import { describe, expect, it } from "vitest";

const CONFIG: ScanConfig = {
  targetDir: "/repo",
  streams: ["agw"],
  maxFileBytes: 1024 * 1024,
  concurrency: { files: 1, agw: 1, pi: 1, oss: 1 },
  reveal: false,
  cacheEnabled: false,
  configHash: "agw-error-codes",
};

const failingAgw = (code: string): Detector => ({
  id: "agw",
  version: "agw@guard",
  scan: () =>
    Promise.resolve({
      status: "error",
      code,
      message: "server said: text exceeds max length",
    }),
});

const depsFor = (detector: Detector): ScanDeps => ({
  detectors: [detector],
  discovery: {
    list: () =>
      Promise.resolve([
        { path: "a.ts", absPath: "/repo/a.ts", mode: 0o10_0644 },
      ]),
  },
  fileSource: {
    read: () =>
      Promise.resolve({
        ok: true as const,
        item: {
          path: "a.ts",
          absPath: "/repo/a.ts",
          sha256: "a".repeat(64),
          sizeBytes: 1,
          text: "x",
        },
      }),
  },
  cache: {
    get: () => undefined,
    set: () => undefined,
    flush: () => Promise.resolve(),
  },
  now: () => 0,
  monotonicNow: () => 0,
});

describe("AGW error codes", () => {
  it.each(AGW_ERROR_CODES)(
    "%s reaches the scan result unchanged",
    async (code) => {
      const out = await runScan(CONFIG, depsFor(failingAgw(code)));
      expect(out.files[0]).toMatchObject({ verdict: "error", code });
      expect(JSON.stringify(out)).not.toContain("server said");
    },
  );
});
