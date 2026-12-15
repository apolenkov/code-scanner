// Diagnostics land in summary.json — a DetectorResult's code/message is
// untrusted text controlled by the adapter (a fake detector can smuggle
// file content or a secret through it). The pipeline boundary must
// normalize them into application-generated diagnostics (spec
// scan-orchestration: a detector error is recorded with "diagnostics
// without content").

import { describe, expect, it } from "vitest";

import type { Detector, DetectorResult } from "../../index.js";
import type { ScanConfig, ScanDeps } from "../scan-orchestrator/scan-orchestrator.js";
import { runScan } from "../scan-orchestrator/scan-orchestrator.js";

const SECRET = "AKIAIOSFODNN7EXAMPLE";

const BASE_CONFIG: ScanConfig = {
  targetDir: "/repo",
  streams: ["oss"],
  maxFileBytes: 1024 * 1024,
  concurrency: { files: 4, agw: 8, pi: 2, oss: 4 },
  reveal: false,
  cacheEnabled: true,
  configHash: "cfg",
};

const detector = (behavior: () => DetectorResult | Promise<DetectorResult>): Detector => ({
  id: "oss",
  version: "oss@test",
  scan: async () => behavior(),
});

const depsFor = (d: Detector): ScanDeps => ({
  detectors: [d],
  discovery: {
    list: () => Promise.resolve([{ path: "a.ts", absPath: "/repo/a.ts", mode: 0o10_0644 }]),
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

const ALLOWLISTED_ERROR_CODES = [
  "oss-gitleaks-exit",
  "oss-fio-timeout",
  "agw-internal",
  "agw-response-overflow",
  "agw-auth",
  "agw-rate-limited",
  "agw-server-error",
  "agw-submit-rejected",
  "agw-verification-required",
  "pi-context-exceeded",
];

describe("detector diagnostics sanitization", () => {
  it("collapses an untrusted error code to a generic one and drops the adapter message", async () => {
    const out = await runScan(
      BASE_CONFIG,
      depsFor(
        detector(() => ({
          status: "error",
          code: `leaked-${SECRET}`,
          message: `failed on chunk: ${SECRET}`,
        })),
      ),
    );
    expect(out.files[0]).toMatchObject({
      verdict: "error",
      code: "detector-error",
    });
    expect(out.diagnostics).toEqual([
      expect.objectContaining({
        code: "detector-error",
        path: "a.ts",
        detector: "oss",
      }),
    ]);
    expect(out.coverage.oss).toMatchObject({ errors: 1 });
    expect(JSON.stringify(out)).not.toContain(SECRET);
  });
});

describe("detector diagnostics sanitization (part 2)", () => {
  it.each(ALLOWLISTED_ERROR_CODES)(
    "keeps allowlisted error code %s but not the adapter message",
    async (code) => {
      const out = await runScan(
        BASE_CONFIG,
        depsFor(
          detector(() => ({
            status: "error",
            code,
            message: `gitleaks stderr: ${SECRET}`,
          })),
        ),
      );
      expect(out.files[0]).toMatchObject({
        verdict: "error",
        code,
      });
      expect(out.diagnostics).toEqual([expect.objectContaining({ code })]);
      expect(JSON.stringify(out)).not.toContain(SECRET);
    },
  );
});

describe("detector diagnostics sanitization (part 3)", () => {
  it("keeps allowlisted secondary diagnostics on an error result", async () => {
    const out = await runScan(
      BASE_CONFIG,
      depsFor(
        detector(() => ({
          status: "error",
          code: "oss-gitleaks-exit",
          diagnostics: [
            { code: "oss-gitleaks-cleanup", message: `temp dir: ${SECRET}` },
            { code: SECRET, message: SECRET },
          ],
        })),
      ),
    );
    expect(out.diagnostics).toEqual([
      expect.objectContaining({ code: "oss-gitleaks-exit" }),
      expect.objectContaining({ code: "oss-gitleaks-cleanup" }),
      expect.objectContaining({ code: "detector-diagnostic" }),
    ]);
    expect(JSON.stringify(out)).not.toContain(SECRET);
  });
});

describe("detector diagnostics sanitization (part 4)", () => {
  it("sanitizes diagnostics attached to an ok result", async () => {
    const out = await runScan(
      BASE_CONFIG,
      depsFor(
        detector(() => ({
          status: "ok",
          findings: [],
          diagnostics: [
            { code: "custom-excerpt-dropped", message: `raw: ${SECRET}` },
            { code: "agw-auth", message: `p=0.87 raw: ${SECRET}` },
            { code: "pi-batch-fallback", message: `raw: ${SECRET}` },
            { code: "pi-batch-misattributed", message: `raw: ${SECRET}` },
            { code: "oss-gitleaks-incomplete", message: `raw: ${SECRET}` },
            { code: SECRET, message: SECRET },
          ],
        })),
      ),
    );
    expect(out.diagnostics).toEqual([
      expect.objectContaining({ code: "custom-excerpt-dropped" }),
      expect.objectContaining({ code: "agw-auth" }),
      expect.objectContaining({ code: "pi-batch-fallback" }),
      expect.objectContaining({ code: "pi-batch-misattributed" }),
      expect.objectContaining({ code: "oss-gitleaks-incomplete" }),
      expect.objectContaining({ code: "detector-diagnostic" }),
    ]);
    expect(JSON.stringify(out)).not.toContain(SECRET);
  });
});

describe("detector diagnostics sanitization (part 5)", () => {
  it.each(["pi-file-too-large", "pi-scan-aborted", "oss-scan-aborted"])(
    "sanitizes diagnostics attached to a skipped result but keeps safe reason %s",
    async (reason) => {
      const out = await runScan(
        BASE_CONFIG,
        depsFor(
          detector(() => ({
            status: "skipped",
            reason,
            diagnostics: [{ code: SECRET, message: `oversize: ${SECRET}` }],
          })),
        ),
      );
      expect(out.diagnostics).toEqual([
        expect.objectContaining({ code: "detector-diagnostic" }),
        expect.objectContaining({ code: reason }),
      ]);
      expect(out.coverage.oss).toMatchObject({ skipped: 1 });
      expect(JSON.stringify(out)).not.toContain(SECRET);
    },
  );
});

describe("detector diagnostics sanitization (part 6)", () => {
  it("never forwards a thrown exception's message", async () => {
    const out = await runScan(
      BASE_CONFIG,
      depsFor(detector(() => Promise.reject(new Error(`spawn died on chunk: ${SECRET}`)))),
    );
    expect(out.files[0]).toMatchObject({
      verdict: "error",
      code: "detector-unhandled",
    });
    expect(out.diagnostics).toEqual([expect.objectContaining({ code: "detector-unhandled" })]);
    expect(JSON.stringify(out)).not.toContain(SECRET);
  });
});
