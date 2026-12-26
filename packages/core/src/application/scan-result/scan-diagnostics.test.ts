// Diagnostics land in summary.json — a DetectorResult's code/message is
// untrusted text controlled by the adapter (a fake detector can smuggle
// file content or a secret through it). The pipeline boundary must
// normalize them into application-generated diagnostics (spec
// scan-orchestration: a detector error is recorded with "diagnostics
// without content").

import { describe, expect, it } from "vitest";

import { type Detector, type DetectorResult, listSafeDiagnosticCodes } from "../../index.js";
import {
  BASE_CONFIG as ORCH_BASE_CONFIG,
  singleFileDeps,
} from "../scan-orchestrator/scan-orchestrator.fixture.js";
import type { ScanConfig } from "../scan-orchestrator/scan-orchestrator.js";
import { runScan } from "../scan-orchestrator/scan-orchestrator.js";

const SECRET = "AKIAIOSFODNN7EXAMPLE";

const BASE_CONFIG: ScanConfig = {
  ...ORCH_BASE_CONFIG,
  streams: ["oss"],
};

const detector = (behavior: () => DetectorResult | Promise<DetectorResult>): Detector => ({
  id: "oss",
  version: "oss@test",
  scan: async () => behavior(),
});

const depsFor = (d: Detector) => singleFileDeps(d);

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

describe("diagnostic vocabulary", () => {
  it("exposes a frozen snapshot of safe codes, never untrusted adapter text", () => {
    const codes = listSafeDiagnosticCodes();
    expect(Object.isFrozen(codes)).toBe(true);
    expect(codes).toContain("oss-gitleaks-incomplete");
    expect(codes).not.toContain(SECRET);
    expect(listSafeDiagnosticCodes()).not.toBe(codes);
  });
});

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
