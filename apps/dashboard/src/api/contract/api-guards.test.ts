import type { PiCoverageSummary } from "@codescan/core";
import { describe, expect, it } from "vitest";

import { makeApiFile, makeFinding, makeScanDetail } from "../../test-utils/fixtures.js";
import { asProgress } from "../http-api/sse-guards.js";
import type { GateDto } from "../types.js";
import { asContext } from "./api-context-guards.js";
import { asCreateScanResult, asFsListing, asQueue, asQueueTicket } from "./api-fs-queue-guards.js";
import { asFilesPage, asFindingsPage, asHealth, asScanDetail } from "./api-guards.js";

const testCase26 = (): void => {
  expect(asScanDetail(makeScanDetail({ gates })).gates).toEqual(gates);
};

const testCase27 = (): void => {
  expect(asScanDetail(makeScanDetail()).gates).toBeUndefined();
};

const testCase28 = (): void => {
  const bad = {
    ...makeScanDetail(),
    gates: { agw: { state: "stalled", errors: 0, pendingFiles: 1 } },
  };
  expect(() => asScanDetail(bad)).toThrow("GET /scans/:id: unexpected response payload");
};

const testCase29 = (): void => {
  const bad = {
    ...makeScanDetail(),
    gates: { agw: { state: "ok", errors: "0", pendingFiles: 0 } },
  };
  expect(() => asScanDetail(bad)).toThrow("GET /scans/:id: unexpected response payload");
};

const testCase30 = async (): Promise<void> => {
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
};

const testCase31 = async (): Promise<void> => {
  const { asSkipAck } = await import("./api-gate-guards.js");
  expect(asSkipAck({ skipped: "agw" })).toEqual({ skipped: "agw" });
  expect(() => asSkipAck({ skipped: 7 })).toThrow("POST /scans/:id/streams/:stream/skip");
};

const testCase17 = (): void => {
  expect(() =>
    asScanDetail({
      ...makeScanDetail(),
      cachePermissionsWarning: "synthetic-private-message",
    }),
  ).toThrow("unexpected response payload");
};

const testCase18 = (): void => {
  expect(asScanDetail({ ...makeScanDetail(), checkedByAll: 0 })).toHaveProperty("checkedByAll", 0);
  expect(asScanDetail(makeScanDetail())).not.toHaveProperty("checkedByAll");
};

const testCase19 = (): void => {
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
};

const testCase20 = (): void => {
  const row = {
    ...makeApiFile({ path: "src/person.ts" }),
    layaAssessment: { status: "error", code: "synthetic" },
  };
  expect(asFilesPage({ items: [row], total: 1 }).items).toHaveLength(1);
};

const testCase21 = (): void => {
  const finding = {
    ...makeFinding({ id: "f1" }),
    piReviews: [{ ...piReview, reason: "token=synthetic-secret" }],
  };
  expect(() => asFindingsPage({ items: [finding], total: 1 })).toThrow(
    "GET /scans/:id/findings: unexpected response payload",
  );
};

const testCase22 = (): void => {
  const badStatusRow = {
    ...makeApiFile({ path: "src/person.ts" }),
    piStatus: "not-reviewed",
  };

  expect(() => asFilesPage({ items: [badStatusRow], total: 1 })).toThrow(
    "GET /scans/:id/files: unexpected response payload",
  );
};

const testCase23 = (): void => {
  const maliciousReasonRow = {
    ...makeApiFile({ path: "src/person.ts" }),
    piStatus: "error",
    piReason: "token=synthetic-secret",
  };

  expect(() => asFilesPage({ items: [maliciousReasonRow], total: 1 })).toThrow(
    "GET /scans/:id/files: unexpected response payload",
  );
};

const testCase24 = (): void => {
  const row = {
    ...makeApiFile({ path: "src/person.ts" }),
    piStatus: "not-selected",
    piReason: "pi-not-selected",
    piSelectionReason: "pi-not-selected",
  };

  expect(() => asFilesPage({ items: [row], total: 1 })).toThrow(
    "GET /scans/:id/files: unexpected response payload",
  );
};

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

const testCase25 = (): void => {
  expect(() => asScanDetail(missingThreshold)).toThrow(
    "GET /scans/:id: unexpected response payload",
  );
  expect(() => asScanDetail(missingSelection)).toThrow(
    "GET /scans/:id: unexpected response payload",
  );
  expect(() => asScanDetail(missingOutcome)).toThrow("GET /scans/:id: unexpected response payload");
};

const testCase1 = (): void => {
  const detail = {
    ...makeScanDetail(),
    usage: { piTokens: { input: 1, output: 2 }, piCalls: 1 },
  };
  // The guard claims `v is ScanUsage`; every required field must be checked,
  // or usage.piAttempts leaks as undefined past the narrowing.
  expect(() => asScanDetail(detail)).toThrow(/unexpected response payload/);
};

const testCase2 = (): void => {
  const detail = {
    ...makeScanDetail(),
    usage: {
      piTokens: { input: 1, output: 2 },
      piCalls: 1,
      piAttempts: 1,
    },
  };
  expect(asScanDetail(detail).usage?.piAttempts).toBe(1);
};

const testCase3 = async (): Promise<void> => {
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
  expect(isProgress({ ...base, streamActivity: { agw: "2000" } })).toBe(false);
};

const testCase4 = (): void => {
  expect(asHealth({ ok: true })).toEqual({ ok: true });
  expect(asHealth({ ok: true, context: false })).toEqual({
    ok: true,
    context: false,
  });
};

const testCase5 = (): void => {
  expect(() => asHealth({ ok: true, context: "yes" })).toThrow("GET /health");
};

const testCase6 = (): void => {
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
};

const testCase7 = (): void => {
  const line = { n: 430, text: "x", truncated: false };
  const base = {
    hit: { start: 430, end: 433 },
    hitLine: 433,
    fileSha: "a".repeat(64),
    lines: [line],
  };
  expect(() => asContext({ ...base, lines: [{ ...line, n: 0 }] })).toThrow("context");
  expect(() => asContext({ ...base, lines: [{ ...line, text: "x".repeat(401) }] })).toThrow(
    "context",
  );
  expect(() => asContext({ ...base, hitLine: "433" })).toThrow("context");
};

const testCase8 = (): void => {
  const body = {
    path: "/home/op",
    parent: null,
    entries: [{ name: "erp", path: "/home/op/erp", isGit: true }],
  };
  expect(asFsListing(body)).toEqual(body);
};

const testCase9 = (): void => {
  const body = {
    path: "/home/op",
    parent: null,
    entries: [],
    truncated: true,
  };
  expect(asFsListing(body)).toEqual(body);
};

const testCase10 = (): void => {
  expect(() =>
    asFsListing({
      path: "/home/op",
      parent: null,
      entries: [{ name: "erp", path: "/home/op/erp", isGit: true, size: 3 }],
    }),
  ).toThrow("GET /fs");
};

const testCase11 = (): void => {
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
};

const testCase12 = (): void => {
  expect(asQueue({ items: [], active: null })).toEqual({
    items: [],
    active: null,
  });
};

const testCase13 = (): void => {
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
};

const testCase14 = (): void => {
  expect(() => asQueueTicket({ state: "waiting" })).toThrow("GET /queue/:ticketId");
};

const testCase15 = (): void => {
  expect(asCreateScanResult({ id: "s1" })).toEqual({ id: "s1" });
  const queued = { ticketId: "t1", queued: true, position: 1 };
  expect(asCreateScanResult(queued)).toEqual(queued);
};

const testCase16 = (): void => {
  expect(() => asCreateScanResult({ id: "s1", ticketId: "t1" })).toThrow("POST /scans");
};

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
  it("rejects nonboolean cache warning payloads at the wire boundary", testCase17);

  it.each([-1, 1.5, Number.MAX_SAFE_INTEGER + 1, Infinity, "1", null])(
    "rejects invalid checkedByAll %s on detail and progress",
    (checkedByAll) => {
      expect(() => asScanDetail({ ...makeScanDetail(), checkedByAll })).toThrow(TypeError);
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

  it("accepts an explicit zero intersection and legacy absence", testCase18);

  it("accepts and preserves Pi coverage, and per-file status", testCase19);

  it("tolerates a stored Laya assessment on an old row", testCase20);

  it("rejects an invalid Pi review instead of leaving a checked-looking row", testCase21);

  it("rejects unknown Pi statuses at the API boundary", testCase22);

  it("rejects untrusted Pi reason text at the API boundary", testCase23);

  it("rejects a safe Pi reason that is invalid as a selection reason", testCase24);

  it("rejects inconsistent Pi coverage instead of inventing zero counts", testCase25);
});

describe("isScanUsage strictness", () => {
  it("rejects a usage payload without piAttempts", testCase1);

  it("accepts a complete usage payload", testCase2);
});

describe("isProgress streamActivity", () => {
  it("accepts an optional string-to-number activity map", testCase3);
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
    expect(asProgress({ ...progress, streamActivity: { agw: 999_000 } }).streamActivity).toEqual({
      agw: 999_000,
    });
  });

  it("rejects non-numeric activity", () => {
    expect(() => asProgress({ ...progress, streamActivity: { agw: "now" } })).toThrow(
      "SSE progress: unexpected response payload",
    );
  });
});

describe("health and context guards", () => {
  it("accepts health with and without the context flag", testCase4);

  it("rejects health with a non-boolean context flag", testCase5);

  it("accepts a context window with hit and numbered lines", testCase6);

  it("rejects a context payload with unnamed or overlong lines", testCase7);
});

describe("folder browser and queue guards", () => {
  it("accepts a directory listing with git markers", testCase8);

  it("accepts a truncated listing", testCase9);

  it("rejects a listing that leaks file metadata", testCase10);

  it("accepts a queue snapshot with an active scan", testCase11);

  it("accepts an empty queue without an active scan", testCase12);

  it("accepts every ticket state", testCase13);

  it("rejects a ticket with an unknown state", testCase14);

  it("accepts both create-scan answers", testCase15);

  it("rejects a create-scan answer that mixes both shapes", testCase16);
});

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

describe("gate lanes guards", () => {
  it("accepts a scan detail carrying gates", testCase26);

  it("accepts a detail without gates from an older server", testCase27);

  it("rejects a detail whose gate state is unknown", testCase28);

  it("rejects a detail whose gate counters are not numbers", testCase29);

  it("accepts progress with gates and rejects malformed ones", testCase30);

  it("accepts a skip acknowledgement and rejects a malformed one", testCase31);
});

it.each([{ pendingTool: 1 }, { activeRetry: "false" }])(
  "rejects invalid retry metadata %j",
  (extra) => {
    const pi = { ...gates.pi, ...extra };
    expect(() => asScanDetail({ ...makeScanDetail(), gates: { pi } })).toThrow();
  },
);

it("rejects an unknown outcome kind", () => {
  const outcome = { kind: "unknown", label: "Unknown", glyph: "?", headline: "Unknown" };
  expect(() => asScanDetail({ ...makeScanDetail(), outcome })).toThrow();
});
