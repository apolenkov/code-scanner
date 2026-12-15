// computeGates state table: file rows, runs, the skipped ledger and the
// live job fold into one lane per stream.

import type { DetectorId } from "@codescan/core";
import type { HistoryFileRow, ScanRecord } from "@codescan/history";
import { describe, expect, it } from "vitest";

import { assertStreamRequest } from "../add-stream/add-stream-validate.js";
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
  streams: new Map(Object.entries(streams) as [DetectorId, "checked" | "skipped" | "error"][]),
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
    splitStep0023();
  });

  it("counts errors with the top error code", () => {
    splitStep0021();
  });

  it("marks skipped running versus finished scans", () => {
    const files = [row("a.ts", { oss: "checked", pi: "skipped" })];
    expect(computeGates(input({ files, status: "running", skipped: ["pi"] })).pi?.state).toBe(
      "skipped",
    );
    expect(computeGates(input({ files, status: "completed", skipped: ["pi"] })).pi?.state).toBe(
      "awaiting-finish",
    );
  });

  splitStep0030();
});

function splitStep0001(
  gates: Record<string, import("./gates.js").GateDto>,
  unread: HistoryFileRow,
): void {
  expect(gates.pi).not.toHaveProperty("attempt");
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
}

function splitStep0002(files: HistoryFileRow[], scan: ScanRecord): void {
  const store = {
    files: () => files,
    getScan: () => scan,
    manifest: () => [{ path: "a.ts" }],
  } as unknown as Parameters<typeof assertStreamRequest>[0]["store"];
  expect(() =>
    assertStreamRequest({
      store: store,
      scanId: "s1",
      scan: scan,
      runs: [],
      request: { detectorId: "oss" },
      mode: "retry",
    }),
  ).toThrow(expect.objectContaining({ code: "invalid-request" }));
}

function splitStep0003(files: HistoryFileRow[], scan: ScanRecord): void {
  splitStep0002(files, scan);
}

function splitStep0004(files: HistoryFileRow[], scan: ScanRecord): void {
  splitStep0003(files, scan);
}

function splitStep0005(files: HistoryFileRow[], scan: ScanRecord): void {
  splitStep0004(files, scan);
}

function splitStep0006(files: HistoryFileRow[], scan: ScanRecord): void {
  splitStep0005(files, scan);
}

function splitStep0007(files: HistoryFileRow[], scan: ScanRecord): void {
  splitStep0006(files, scan);
}

function splitStep0008(files: HistoryFileRow[], scan: ScanRecord): void {
  splitStep0007(files, scan);
}

function splitStep0009(files: HistoryFileRow[], scan: ScanRecord): void {
  splitStep0008(files, scan);
}

function splitStep0010(files: HistoryFileRow[], scan: ScanRecord): void {
  splitStep0009(files, scan);
}

function splitStep0011(files: HistoryFileRow[], scan: ScanRecord): void {
  splitStep0010(files, scan);
}

function splitStep0012(files: HistoryFileRow[], scan: ScanRecord): void {
  splitStep0011(files, scan);
}

function splitStep0013(files: HistoryFileRow[], scan: ScanRecord): void {
  splitStep0012(files, scan);
}

function splitStep0014(files: HistoryFileRow[], scan: ScanRecord): void {
  splitStep0013(files, scan);
}

function splitStep0015(files: HistoryFileRow[], scan: ScanRecord): void {
  splitStep0014(files, scan);
}

function splitStep0016(files: HistoryFileRow[], scan: ScanRecord): void {
  splitStep0015(files, scan);
}

function splitStep0017(files: HistoryFileRow[], scan: ScanRecord): void {
  splitStep0016(files, scan);
}

function splitStep0018(files: HistoryFileRow[], scan: ScanRecord): void {
  splitStep0017(files, scan);
}

function splitStep0019(files: HistoryFileRow[], scan: ScanRecord): void {
  splitStep0018(files, scan);
}

function splitObject0001() {
  return {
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
  };
}

type SplitObject0002Type = Pick<NonNullable<Partial<GatesInput> | undefined>, "runs">;
function splitObject0002(): SplitObject0002Type {
  return {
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
  };
}

type SplitObject0003Type = Pick<
  HistoryFileRow,
  "path" | "sha256" | "verdict" | "skipReason" | "errorCode" | "streams"
>;
function splitObject0003(): SplitObject0003Type {
  return {
    path: "a.ts",
    sha256: "sha",
    verdict: "clean",
    skipReason: undefined,
    errorCode: undefined,
    streams: new Map([["oss", "checked"] as const]),
  };
}

type SplitObject0004Type = Pick<
  { state: string; errors: number; pendingFiles: number; maxAttempts: number; lastError: string },
  "state" | "errors" | "pendingFiles" | "maxAttempts" | "lastError"
>;
function splitObject0004(): SplitObject0004Type {
  return {
    state: "errors",
    errors: 1,
    pendingFiles: 0,
    maxAttempts: 2,
    lastError: "file-read-failed",
  };
}

function splitStep0020(): void {
  it("rejects retry of a routine skipped binary with invalid-request", () => {
    const files = [row("a.ts", { oss: "skipped" })];
    const gates = computeGates(input({ files, streams: ["oss"], status: "completed" }));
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
      ...splitObject0001(),
    } as unknown as ScanRecord;
    splitStep0019(files, scan);
  });
}

function splitStep0021(): void {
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
}

function splitStep0022(): void {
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
}

function splitStep0023(): void {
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
}

function splitStep0024(): void {
  const unread: HistoryFileRow = {
    ...row("locked.txt", { oss: "skipped" }, "file-read-failed"),
    verdict: "error",
  };
  const gates = computeGates(input({ files: [unread], streams: ["oss", "pi"], maxAttempts: 2 }));
  expect(gates.oss).toEqual({
    ...splitObject0004(),
  });
  expect(gates.pi).toMatchObject({
    state: "ok",
    errors: 0,
    pendingFiles: 0,
  });
  splitStep0001(gates, unread);
}

function splitStep0025(): void {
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
}

function splitStep0026(): void {
  const missing = computeGates(
    input({
      files: [
        {
          ...splitObject0003(),
        },
      ],
    }),
  );
  expect(missing.pi?.pendingFiles).toBe(1);
  expect(missing.pi?.state).toBe("retrying");
}

function splitStep0027(): void {
  it("flags a foreign running stream run as retrying", () => {
    const gates = computeGates(
      input({
        files: [row("a.ts", { oss: "checked", pi: "error" }, "flaky")],
        ...splitObject0002(),
      }),
    );
    expect(gates.pi?.state).toBe("retrying");
  });
  splitStep0020();
}

function splitStep0028(): void {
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
  splitStep0027();
}

function splitStep0029(): void {
  it("counts missing stream entries and errors as tails", () => {
    splitStep0026();
  });
  it("reports exhausted attempts on terminal errors", () => {
    const gates = computeGates(
      input({
        files: [row("a.ts", { oss: "error" }, "flaky")],
        maxAttempts: 2,
      }),
    );
    expect(gates.oss).toMatchObject({ attempt: 2, maxAttempts: 2 });
    const unbounded = computeGates(input({ files: [row("a.ts", { oss: "error" }, "flaky")] }));
    expect(unbounded.oss).not.toHaveProperty("attempt");
    expect(unbounded.oss).not.toHaveProperty("maxAttempts");
  });
  splitStep0028();
}

function splitStep0030(): void {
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
    splitStep0024();
  });
  it("treats routine skipped files as clean, not retrying", () => {
    splitStep0025();
  });
  it("counts skipped as tails only with a skipped ledger entry", () => {
    splitStep0022();
  });
  splitStep0029();
}
