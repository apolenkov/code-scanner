import type { PiCoverageSummary } from "@codescan/core";
import { describe, expect, it } from "vitest";

import {
  makeApiFile,
  makeFinding,
  makeScanDetail,
} from "../test-utils/fixtures.js";
import { asContext } from "./api-context-guards.js";
import {
  asCreateScanResult,
  asFsListing,
  asQueue,
  asQueueTicket,
} from "./api-fs-queue-guards.js";
import {
  asFilesPage,
  asFindingsPage,
  asHealth,
  asScanDetail,
} from "./api-guards.js";
import { asProgress } from "./sse-guards.js";
import type { GateDto } from "./types.js";

const piReview = {
  sourceId: "agw:source-1",
  findingId: "f1",
  sourceDetector: "agw",
  verdict: "uncertain",
  reason: "insufficient-evidence",
  span: { startLine: 7, endLine: 8 },
  provenance: {
    providerId: "gateway",
    modelId: "model-a",
    modelRevision: "unknown",
    routeFingerprint: "route-fingerprint",
    detectorVersion: "pi@1",
    contractVersion: "pi-review-v1",
  },
} as const;

describe("Pi report block response guards", () => {
  it("rejects nonboolean cache warning payloads at the wire boundary", () => {
    expect(() =>
      asScanDetail({
        ...makeScanDetail(),
        cachePermissionsWarning: "synthetic-private-message",
      }),
    ).toThrow("unexpected response payload");
  });

  it.each([-1, 1.5, Number.MAX_SAFE_INTEGER + 1, Infinity, "1", null])(
    "rejects invalid checkedByAll %s on detail and progress",
    (checkedByAll) => {
      expect(() => asScanDetail({ ...makeScanDetail(), checkedByAll })).toThrow(
        TypeError,
      );
      expect(() =>
        asProgress({
          done: 0,
          total: 2,
          perStream: {},
          phase: { name: "scan" },
          at: 0,
          checkedByAll,
        }),
      ).toThrow(TypeError);
    },
  );

  it("accepts an explicit zero intersection and legacy absence", () => {
    expect(
      asScanDetail({ ...makeScanDetail(), checkedByAll: 0 }),
    ).toHaveProperty("checkedByAll", 0);
    expect(asScanDetail(makeScanDetail())).not.toHaveProperty("checkedByAll");
  });

  it("accepts and preserves Pi coverage, and per-file status", () => {
    const detail = makeScanDetail({
      piCoverage: {
        mode: "triage",
        threshold: 0.3,
        eligible: 2,
        selected: 1,
        checked: 1,
        notSelected: 1,
        errors: 0,
        technicalSkipped: 0,
        calls: 1,
      },
      piProvenance: piReview.provenance,
    });
    expect(asScanDetail(detail).piCoverage).toEqual(detail.piCoverage);

    const row = {
      ...makeApiFile({ path: "src/person.ts" }),
      piStatus: "checked",
      piReason: "laya-threshold",
      piSelectionReason: "laya-threshold",
    };
    expect(asFilesPage({ items: [row], total: 1 }).items[0]).toEqual(row);
  });

  it("tolerates a stored Laya assessment on an old row", () => {
    const row = {
      ...makeApiFile({ path: "src/person.ts" }),
      layaAssessment: { status: "error", code: "synthetic" },
    };
    expect(asFilesPage({ items: [row], total: 1 }).items).toHaveLength(1);
  });

  it("rejects an invalid Pi review instead of leaving a checked-looking row", () => {
    const finding = {
      ...makeFinding({ id: "f1" }),
      piReviews: [{ ...piReview, reason: "token=synthetic-secret" }],
    };
    expect(() => asFindingsPage({ items: [finding], total: 1 })).toThrow(
      "GET /scans/:id/findings: unexpected response payload",
    );
  });

  it("rejects unknown Pi statuses at the API boundary", () => {
    const badStatusRow = {
      ...makeApiFile({ path: "src/person.ts" }),
      piStatus: "not-reviewed",
    };

    expect(() => asFilesPage({ items: [badStatusRow], total: 1 })).toThrow(
      "GET /scans/:id/files: unexpected response payload",
    );
  });

  it("rejects untrusted Pi reason text at the API boundary", () => {
    const maliciousReasonRow = {
      ...makeApiFile({ path: "src/person.ts" }),
      piStatus: "error",
      piReason: "token=synthetic-secret",
    };

    expect(() =>
      asFilesPage({ items: [maliciousReasonRow], total: 1 }),
    ).toThrow("GET /scans/:id/files: unexpected response payload");
  });

  it("rejects a safe Pi reason that is invalid as a selection reason", () => {
    const row = {
      ...makeApiFile({ path: "src/person.ts" }),
      piStatus: "not-selected",
      piReason: "pi-not-selected",
      piSelectionReason: "pi-not-selected",
    };

    expect(() => asFilesPage({ items: [row], total: 1 })).toThrow(
      "GET /scans/:id/files: unexpected response payload",
    );
  });

  it("rejects inconsistent Pi coverage instead of inventing zero counts", () => {
    const missingThreshold = makeScanDetail({
      piCoverage: {
        mode: "triage",
        eligible: 1,
        selected: 1,
        checked: 1,
        notSelected: 0,
        errors: 0,
        technicalSkipped: 0,
        calls: 1,
      } as PiCoverageSummary,
    });
    const missingSelection = makeScanDetail({
      piCoverage: {
        mode: "triage",
        threshold: 0.3,
        eligible: 1,
        selected: 0,
        checked: 0,
        notSelected: 0,
        errors: 0,
        technicalSkipped: 0,
        calls: 0,
      },
    });
    const missingOutcome = makeScanDetail({
      piCoverage: {
        mode: "triage",
        threshold: 0.3,
        eligible: 1,
        selected: 1,
        checked: 0,
        notSelected: 0,
        errors: 0,
        technicalSkipped: 0,
        calls: 0,
      },
    });

    expect(() => asScanDetail(missingThreshold)).toThrow(
      "GET /scans/:id: unexpected response payload",
    );
    expect(() => asScanDetail(missingSelection)).toThrow(
      "GET /scans/:id: unexpected response payload",
    );
    expect(() => asScanDetail(missingOutcome)).toThrow(
      "GET /scans/:id: unexpected response payload",
    );
  });
});

describe("isScanUsage strictness", () => {
  it("rejects a usage payload without piAttempts", () => {
    const detail = {
      ...makeScanDetail(),
      usage: { piTokens: { input: 1, output: 2 }, piCalls: 1 },
    };
    // The guard claims `v is ScanUsage`; every required field must be checked,
    // or usage.piAttempts leaks as undefined past the narrowing.
    expect(() => asScanDetail(detail)).toThrow(/unexpected response payload/);
  });

  it("accepts a complete usage payload", () => {
    const detail = {
      ...makeScanDetail(),
      usage: {
        piTokens: { input: 1, output: 2 },
        piCalls: 1,
        piAttempts: 1,
      },
    };
    expect(asScanDetail(detail).usage?.piAttempts).toBe(1);
  });
});

describe("isProgress streamActivity", () => {
  it("accepts an optional string-to-number activity map", async () => {
    const { isProgress } = await import("./api-guards.js");
    const base = {
      done: 1,
      total: 2,
      perStream: { agw: { checked: 1, skipped: 0, errors: 0 } },
      phase: { name: "scan" },
      at: 2000,
    };
    expect(isProgress(base)).toBe(true);
    expect(isProgress({ ...base, streamActivity: { agw: 2000 } })).toBe(true);
    expect(isProgress({ ...base, streamActivity: { agw: "2000" } })).toBe(
      false,
    );
  });
});

describe("streamActivity guard", () => {
  const progress = {
    done: 10,
    total: 100,
    perStream: {},
    phase: { name: "scan" },
    at: 1_000_000,
  };

  it("accepts progress without activity and with numeric activity", () => {
    expect(asProgress(progress).streamActivity).toBeUndefined();
    expect(
      asProgress({ ...progress, streamActivity: { agw: 999_000 } })
        .streamActivity,
    ).toEqual({ agw: 999_000 });
  });

  it("rejects non-numeric activity", () => {
    expect(() =>
      asProgress({ ...progress, streamActivity: { agw: "now" } }),
    ).toThrow("SSE progress: unexpected response payload");
  });
});

describe("health and context guards", () => {
  it("accepts health with and without the context flag", () => {
    expect(asHealth({ ok: true })).toEqual({ ok: true });
    expect(asHealth({ ok: true, context: false })).toEqual({
      ok: true,
      context: false,
    });
  });

  it("rejects health with a non-boolean context flag", () => {
    expect(() => asHealth({ ok: true, context: "yes" })).toThrow("GET /health");
  });

  it("accepts a context window with hit and numbered lines", () => {
    const body = {
      hit: { start: 433, end: 433 },
      hitLine: 433,
      fileSha: "a".repeat(64),
      lines: [
        { n: 430, text: "## Contacts", truncated: false },
        { n: 433, text: "Contact: hidden", truncated: true },
      ],
    };
    expect(asContext(body)).toEqual(body);
  });

  it("rejects a context payload with unnamed or overlong lines", () => {
    const line = { n: 430, text: "x", truncated: false };
    const base = {
      hit: { start: 430, end: 433 },
      hitLine: 433,
      fileSha: "a".repeat(64),
      lines: [line],
    };
    expect(() => asContext({ ...base, lines: [{ ...line, n: 0 }] })).toThrow(
      "context",
    );
    expect(() =>
      asContext({ ...base, lines: [{ ...line, text: "x".repeat(401) }] }),
    ).toThrow("context");
    expect(() => asContext({ ...base, hitLine: "433" })).toThrow("context");
  });
});

describe("folder browser and queue guards", () => {
  it("accepts a directory listing with git markers", () => {
    const body = {
      path: "/home/op",
      parent: null,
      entries: [{ name: "erp", path: "/home/op/erp", isGit: true }],
    };
    expect(asFsListing(body)).toEqual(body);
  });

  it("accepts a truncated listing", () => {
    const body = {
      path: "/home/op",
      parent: null,
      entries: [],
      truncated: true,
    };
    expect(asFsListing(body)).toEqual(body);
  });

  it("rejects a listing that leaks file metadata", () => {
    expect(() =>
      asFsListing({
        path: "/home/op",
        parent: null,
        entries: [{ name: "erp", path: "/home/op/erp", isGit: true, size: 3 }],
      }),
    ).toThrow("GET /fs");
  });

  it("accepts a queue snapshot with an active scan", () => {
    const body = {
      items: [
        {
          ticketId: "t1",
          targetDir: "/home/op/erp",
          repoName: "erp",
          position: 1,
          enqueuedAt: 7,
        },
      ],
      active: { scanId: "s1", targetDir: "/home/op/w", repoName: "w" },
    };
    expect(asQueue(body)).toEqual(body);
  });

  it("accepts an empty queue without an active scan", () => {
    expect(asQueue({ items: [], active: null })).toEqual({
      items: [],
      active: null,
    });
  });

  it("accepts every ticket state", () => {
    expect(asQueueTicket({ state: "queued", position: 2 })).toEqual({
      state: "queued",
      position: 2,
    });
    expect(asQueueTicket({ state: "started", scanId: "s9" })).toEqual({
      state: "started",
      scanId: "s9",
    });
    expect(asQueueTicket({ state: "cancelled" })).toEqual({
      state: "cancelled",
    });
    const failed = {
      state: "failed",
      error: { code: "target-gone", message: "gone" },
    };
    expect(asQueueTicket(failed)).toEqual(failed);
  });

  it("rejects a ticket with an unknown state", () => {
    expect(() => asQueueTicket({ state: "waiting" })).toThrow(
      "GET /queue/:ticketId",
    );
  });

  it("accepts both create-scan answers", () => {
    expect(asCreateScanResult({ id: "s1" })).toEqual({ id: "s1" });
    const queued = { ticketId: "t1", queued: true, position: 1 };
    expect(asCreateScanResult(queued)).toEqual(queued);
  });

  it("rejects a create-scan answer that mixes both shapes", () => {
    expect(() => asCreateScanResult({ id: "s1", ticketId: "t1" })).toThrow(
      "POST /scans",
    );
  });
});

describe("gate lanes guards", () => {
  const gates: Readonly<Record<string, GateDto>> = {
    agw: {
      state: "errors",
      errors: 2,
      pendingFiles: 2,
      lastError: "agw-auth",
    },
    pi: { state: "awaiting-finish", errors: 0, pendingFiles: 3 },
    oss: { state: "ok", errors: 0, pendingFiles: 0 },
  };

  it("accepts a scan detail carrying gates", () => {
    expect(asScanDetail(makeScanDetail({ gates })).gates).toEqual(gates);
  });

  it("accepts a detail without gates from an older server", () => {
    expect(asScanDetail(makeScanDetail()).gates).toBeUndefined();
  });

  it("rejects a detail whose gate state is unknown", () => {
    const bad = {
      ...makeScanDetail(),
      gates: { agw: { state: "stalled", errors: 0, pendingFiles: 1 } },
    };
    expect(() => asScanDetail(bad)).toThrow(
      "GET /scans/:id: unexpected response payload",
    );
  });

  it("rejects a detail whose gate counters are not numbers", () => {
    const bad = {
      ...makeScanDetail(),
      gates: { agw: { state: "ok", errors: "0", pendingFiles: 0 } },
    };
    expect(() => asScanDetail(bad)).toThrow(
      "GET /scans/:id: unexpected response payload",
    );
  });

  it("accepts progress with gates and rejects malformed ones", async () => {
    const { isProgress } = await import("./api-guards.js");
    const base = {
      done: 1,
      total: 2,
      perStream: { agw: { checked: 1, skipped: 0, errors: 0 } },
      phase: { name: "scan" },
      at: 2000,
    };
    expect(isProgress({ ...base, gates })).toBe(true);
    expect(
      isProgress({
        ...base,
        gates: { agw: { state: "ok", errors: 0 } },
      }),
    ).toBe(false);
  });

  it("accepts a skip acknowledgement and rejects a malformed one", async () => {
    const { asSkipAck } = await import("./api-gate-guards.js");
    expect(asSkipAck({ skipped: "agw" })).toEqual({ skipped: "agw" });
    expect(() => asSkipAck({ skipped: 7 })).toThrow(
      "POST /scans/:id/streams/:stream/skip",
    );
  });
});
