// computeGates state table: file rows, runs, the skipped ledger and the
// live job fold into one lane per stream.

import type { DetectorId } from "@codescan/core";
import type { HistoryFileRow, ScanRecord } from "@codescan/history";
import { describe, expect, it } from "vitest";

import { assertStreamRequest } from "./add-stream-validate.js";
import type { GatesInput } from "./gates.js";
import { computeGates } from "./gates.js";

const row = (
  path: string,
  streams: Readonly<Record<string, string>>,
  errorCode?: string,
): HistoryFileRow => ({
  path,
  sha256: "sha",
  verdict: "clean",
  skipReason: undefined,
  errorCode,
  streams: new Map(
    Object.entries(streams) as [DetectorId, "checked" | "skipped" | "error"][],
  ),
});

const input = (over: Partial<GatesInput> = {}): GatesInput => ({
  files: [],
  streams: ["oss", "pi"],
  runs: [],
  status: "completed",
  skipped: [],
  live: false,
  ...over,
});

describe("computeGates", () => {
  it("reports ok for fully checked streams", () => {
    const gates = computeGates(
      input({
        files: [
          row("a.ts", { oss: "checked", pi: "checked" }),
          row("b.ts", { oss: "checked", pi: "checked" }),
        ],
      }),
    );
    expect(gates.oss).toMatchObject({
      state: "ok",
      errors: 0,
      pendingFiles: 0,
    });
    expect(gates.pi?.state).toBe("ok");
  });

  it("counts errors with the top error code", () => {
    const gates = computeGates(
      input({
        files: [
          row("a.ts", { oss: "error", pi: "checked" }, "flaky"),
          row("b.ts", { oss: "error", pi: "checked" }, "flaky"),
          row("c.ts", { oss: "error", pi: "checked" }, "other"),
          row("d.ts", { oss: "checked", pi: "checked" }),
        ],
      }),
    );
    expect(gates.oss).toMatchObject({
      state: "errors",
      errors: 3,
      pendingFiles: 3,
      lastError: "flaky",
    });
  });

  it("marks skipped running versus finished scans", () => {
    const files = [row("a.ts", { oss: "checked", pi: "skipped" })];
    expect(
      computeGates(input({ files, status: "running", skipped: ["pi"] })).pi
        ?.state,
    ).toBe("skipped");
    expect(
      computeGates(input({ files, status: "completed", skipped: ["pi"] })).pi
        ?.state,
    ).toBe("awaiting-finish");
  });

  it("marks live retry jobs and terminal tails as retrying", () => {
    const files = [row("a.ts", { oss: "checked", pi: "error" }, "flaky")];
    const retrying = computeGates(
      input({ files, live: true, retryAttempts: new Map([["pi", 1]]) }),
    );
    expect(retrying.pi).toMatchObject({
      state: "retrying",
      attempt: 1,
    });
    const tails = computeGates(input({ files }));
    expect(tails.pi?.state).toBe("errors");
  });

  it("counts an unread file as an error, as the coverage does", () => {
    const unread: HistoryFileRow = {
      ...row("locked.txt", { oss: "skipped" }, "file-read-failed"),
      verdict: "error",
    };
    const gates = computeGates(
      input({ files: [unread], streams: ["oss", "pi"], maxAttempts: 2 }),
    );
    // Nothing to retry and no retry round was spent on it.
    expect(gates.oss).toEqual({
      state: "errors",
      errors: 1,
      pendingFiles: 0,
      maxAttempts: 2,
      lastError: "file-read-failed",
    });
    // Pi has no verdict for a file that was never read — that must not
    // fabricate a pending tail for it either.
    expect(gates.pi).toMatchObject({
      state: "ok",
      errors: 0,
      pendingFiles: 0,
    });
    expect(gates.pi).not.toHaveProperty("attempt");

    // A skipped-ledger entry must not turn the same unreadable file into a
    // pending tail for a retry either.
    const ledger = computeGates(
      input({
        files: [unread],
        streams: ["oss"],
        status: "running",
        skipped: ["oss"],
      }),
    );
    expect(ledger.oss).toMatchObject({
      state: "skipped",
      errors: 1,
      pendingFiles: 0,
    });
  });

  it("treats routine skipped files as clean, not retrying", () => {
    const gates = computeGates(
      input({
        files: [row("a.ts", { oss: "checked", pi: "skipped" })],
      }),
    );
    expect(gates.pi).toMatchObject({
      state: "ok",
      errors: 0,
      pendingFiles: 0,
    });
    expect(gates.oss?.state).toBe("ok");
  });

  it("counts skipped as tails only with a skipped ledger entry", () => {
    const routine = computeGates(
      input({
        files: [row("a.ts", { oss: "checked", pi: "skipped" })],
      }),
    );
    expect(routine.pi?.pendingFiles).toBe(0);
    const flagged = computeGates(
      input({
        files: [row("a.ts", { oss: "checked", pi: "skipped" })],
        status: "completed",
        skipped: ["pi"],
      }),
    );
    expect(flagged.pi?.state).toBe("awaiting-finish");
    expect(flagged.pi?.pendingFiles).toBe(1);
  });

  it("counts missing stream entries and errors as tails", () => {
    const missing = computeGates(
      input({
        files: [
          {
            path: "a.ts",
            sha256: "sha",
            verdict: "clean",
            skipReason: undefined,
            errorCode: undefined,
            streams: new Map([["oss", "checked"] as const]),
          },
        ],
      }),
    );
    expect(missing.pi?.pendingFiles).toBe(1);
    expect(missing.pi?.state).toBe("retrying");
  });

  it("reports exhausted attempts on terminal errors", () => {
    const gates = computeGates(
      input({
        files: [row("a.ts", { oss: "error" }, "flaky")],
        maxAttempts: 2,
      }),
    );
    expect(gates.oss).toMatchObject({ attempt: 2, maxAttempts: 2 });
    const unbounded = computeGates(
      input({ files: [row("a.ts", { oss: "error" }, "flaky")] }),
    );
    expect(unbounded.oss).not.toHaveProperty("attempt");
    expect(unbounded.oss).not.toHaveProperty("maxAttempts");
  });

  it("counts undispatched files as pending from the manifest", () => {
    const gates = computeGates(
      input({
        files: [row("a.ts", { oss: "checked", pi: "checked" })],
        status: "running",
        live: true,
        manifestTotal: 2,
      }),
    );
    expect(gates.oss).toMatchObject({ state: "running", pendingFiles: 1 });
    expect(gates.pi).toMatchObject({ state: "running", pendingFiles: 1 });
  });

  it("flags a foreign running stream run as retrying", () => {
    const gates = computeGates(
      input({
        files: [row("a.ts", { oss: "checked", pi: "error" }, "flaky")],
        runs: [
          {
            id: 7,
            scanId: "s1",
            kind: "stream",
            streamKey: "pi",
            detectorFp: "pi@1",
            inputFp: "cfg",
            status: "running",
            startedAt: 1,
            finishedAt: undefined,
            doneAtStart: 0,
            doneAtEnd: undefined,
            detail: undefined,
          },
        ],
      }),
    );
    expect(gates.pi?.state).toBe("retrying");
  });

  it("rejects retry of a routine skipped binary with invalid-request", () => {
    const files = [row("a.ts", { oss: "skipped" })];
    const gates = computeGates(
      input({ files, streams: ["oss"], status: "completed" }),
    );
    expect(gates.oss?.state).toBe("ok");
    const scan = {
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
    } as unknown as ScanRecord;
    const store = {
      files: () => files,
      getScan: () => scan,
      manifest: () => [{ path: "a.ts" }],
    } as unknown as Parameters<typeof assertStreamRequest>[0];
    expect(() =>
      assertStreamRequest(
        store,
        "s1",
        scan,
        [],
        { detectorId: "oss" },
        "retry",
      ),
    ).toThrow(expect.objectContaining({ code: "invalid-request" }));
  });
});
