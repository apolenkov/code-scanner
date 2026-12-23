// Retry validation ignores body ossTools: gate retry is per detectorId,
// subsets ride add-stream. A saved oss:fio subset retried with a matching
// body subset is not a full-stream retry, so it 422s.

import type { HistoryStore, ScanRecord } from "@codescan/history";
import { openHistory } from "@codescan/history";
import { describe, expect, it } from "vitest";

import { assertStreamRequest } from "./add-stream-validate.js";

const scanWithSubset = (): ScanRecord =>
  ({
    id: "s1",
    targetDir: "/repo",
    headSha: "head",
    startedAt: 1,
    finishedAt: 2,
    status: "completed",
    streams: ["oss"],
    configHash: "cfg",
    reveal: false,
    progressDone: 1,
    progressTotal: 1,
    summary: null,
    request: {
      v: 1,
      streams: ["oss"],
      ossTools: ["fio"],
      maxFileBytes: 1024,
      inputHashes: {
        internalDomains: "d",
        roster: "r",
        customSpecs: "s",
      },
      detectors: ["oss@1"],
    },
    progress: undefined,
    streamState: undefined,
  }) as unknown as ScanRecord;

describe("terminal manifest tails", () => {
  it.each(["failed", "stopped-manual"] as const)(
    "accepts missing manifest rows of a %s scan",
    (status) => {
      const store = openHistory(":memory:");
      const request = scanWithSubset().request;
      if (request === undefined) throw new Error("expected saved request");
      try {
        store.openScan({
          id: "s1",
          targetDir: "/repo",
          streams: ["agw"],
          configHash: "cfg",
          reveal: false,
          total: 1,
          startedAt: 1,
          request: {
            ...request,
            streams: ["agw"],
            detectors: ["agw@1"],
          },
        });
        assertTerminalTailAccepted(store, status);
      } finally {
        store.close();
      }
    },
  );
});

describe("retry ignores body ossTools", () => {
  it("rejects a subset retry that names its own tools", () => {
    const scan = scanWithSubset();
    const files = [
      {
        path: "a.ts",
        sha256: "sha",
        verdict: "clean",
        skipReason: undefined,
        errorCode: "flaky",
        streams: new Map([["oss", "error"] as const]),
      },
    ];
    const store = {
      files: () => files,
      getScan: () => scan,
      manifest: () => [{ path: "a.ts" }],
    } as unknown as Parameters<typeof assertStreamRequest>[0]["store"];
    expect(() => {
      assertStreamRequest({
        store: store,
        scanId: "s1",
        scan: scan,
        runs: [],
        request: { detectorId: "oss", ossTools: ["fio"] },
        mode: "retry",
      });
    }).toThrow(expect.objectContaining({ code: "invalid-request" }));
  });
});

function assertTerminalTailAccepted(
  store: HistoryStore,
  status: "stopped-manual" | "failed",
): void {
  store.recordManifest("s1", [{ path: "a.ts", mode: 0o10_0644 }]);
  store.finishScan("s1", status, undefined, 2);
  const scan = store.getScan("s1");
  if (scan === undefined) throw new Error("expected scan");
  expect(() => {
    assertStreamRequest({
      store: store,
      scanId: "s1",
      scan: scan,
      runs: store.scanRuns("s1"),
      request: { detectorId: "agw" },
      mode: "retry",
    });
  }).not.toThrow();
}
