import type { DetectorInput, DetectorResult, TokenUsage } from "@codescan/core";
import { describe, expect, it, vi } from "vitest";

import type { PiSpawnFn } from "../pi.adapter.js";
import {
  batchJsonl,
  createFakeChild,
  input,
  item,
  portsFor,
  registerCleanup,
  spawnResponding,
} from "./pi-batch.fixture.js";
import type { PiBatchPorts } from "./pi-batch.js";
import { createPiBatchScan } from "./pi-batch.js";

const usageOf = (result: DetectorResult | undefined): TokenUsage | undefined =>
  result !== undefined && result.status !== "skipped" ? result.usage : undefined;

const fallbackByPath = (byPath: Readonly<Record<string, TokenUsage>>): PiBatchPorts["scanFile"] =>
  vi.fn<PiBatchPorts["scanFile"]>((input: DetectorInput) => {
    const usage = byPath[input.item.path];
    return Promise.resolve({
      status: "ok" as const,
      findings: [],
      ...(usage === undefined ? {} : { usage }),
    });
  });

const tokenTotals = (
  results: readonly DetectorResult[],
): { readonly input: number; readonly output: number } =>
  results.reduce(
    (sum, r) => ({
      input: sum.input + (usageOf(r)?.input ?? 0),
      output: sum.output + (usageOf(r)?.output ?? 0),
    }),
    { input: 0, output: 0 },
  );

const expectOkWithFallback = (results: readonly DetectorResult[], count: number): void => {
  expect(results).toHaveLength(count);
  results.forEach((result) => {
    expect(result.status).toBe("ok");
  });
  results.forEach((result) => {
    if (result.status === "ok") {
      expect(result.diagnostics?.map((d) => d.code)).toContain("pi-batch-fallback");
    }
  });
};

registerCleanup();

const uncoveredFileNumbersTest = (): void => {
  it("re-checks every member per file on uncovered file numbers, tagging each", async () => {
    // `file: 9` cannot belong to a two-member sub-batch — invalid coverage.
    const spawn = spawnResponding(batchJsonl({ files: [{ file: 9, findings: [] }] }));
    const scanFile = fallbackByPath({
      "a.ts": { input: 10, output: 2, attempts: 1 },
      "b.ts": { input: 20, output: 4, attempts: 1 },
    });
    const scanBatch = createPiBatchScan(portsFor(spawn, { scanFile }));
    const results = await scanBatch([input(item("a", "a.ts")), input(item("b", "b.ts"))]);
    // The package call itself is never retried.
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(scanFile).toHaveBeenCalledTimes(2);
    expectOkWithFallback(results, 2);
    // The spent batch usage lands wholly on the first member, its own
    // fallback usage sums on top; attempts = batch call + own calls.
    expect(usageOf(results[0])).toEqual({
      input: 9010,
      output: 2102,
      attempts: 2,
    });
    expect(usageOf(results[1])).toEqual({
      input: 20,
      output: 4,
      attempts: 1,
    });
  });
};

const accountingExampleTest = (): void => {
  it("matches the spec accounting example: attempts 2/2/1, tokens 12 100/3 900", async () => {
    const spawn = spawnResponding(batchJsonl("not a batch verdict"));
    const scanFile = fallbackByPath({
      "a.ts": { input: 1000, output: 600, attempts: 1 },
      "b.ts": { input: 1200, output: 700, attempts: 2 },
      "c.ts": { input: 900, output: 500, attempts: 1 },
    });
    const scanBatch = createPiBatchScan(portsFor(spawn, { scanFile }));
    const results = await scanBatch([
      input(item("a", "a.ts")),
      input(item("b", "b.ts")),
      input(item("c", "c.ts")),
    ]);
    expect(results.map(usageOf)).toEqual([
      { input: 10_000, output: 2700, attempts: 2 },
      { input: 1200, output: 700, attempts: 2 },
      { input: 900, output: 500, attempts: 1 },
    ]);
    // piAttempts equivalent: 1 package + 1+2+1 fallback invocations.
    const attempts = results.reduce((sum, r) => sum + (usageOf(r)?.attempts ?? 0), 0);
    expect(attempts).toBe(5);
    expect(tokenTotals(results)).toEqual({ input: 12_100, output: 3900 });
  });
};

const processFailureFallbackTest = (): void => {
  it.each([
    ["a nonzero process exit", batchJsonl({ files: [] }), 2],
    ["a missing message", "", 0],
    ["an abnormal stop reason", batchJsonl({ files: [] }, undefined, "length"), 0],
  ])("falls back per file on %s", async (_label, stdout, code) => {
    const spawn = spawnResponding(stdout, code);
    const scanFile = fallbackByPath({
      "a.ts": { input: 10, output: 2, attempts: 1 },
      "b.ts": { input: 20, output: 4, attempts: 1 },
    });
    const scanBatch = createPiBatchScan(portsFor(spawn, { scanFile }));
    const results = await scanBatch([input(item("a", "a.ts")), input(item("b", "b.ts"))]);
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(scanFile).toHaveBeenCalledTimes(2);
    expectOkWithFallback(results, 2);
  });
};

const unverifiableTest = (): void => {
  it("falls back the whole sub-batch when one member is unverifiable", async () => {
    const answer = {
      files: [
        {
          file: 1,
          findings: [
            {
              kind: "person-name",
              line: 1,
              excerpt: "text that is nowhere",
              rationale: "r",
            },
          ],
        },
        { file: 2, findings: [] },
      ],
    };
    const spawn = spawnResponding(batchJsonl(answer));
    const scanFile = fallbackByPath({
      "a.ts": { input: 10, output: 2, attempts: 1 },
      "b.ts": { input: 20, output: 4, attempts: 1 },
    });
    const scanBatch = createPiBatchScan(portsFor(spawn, { scanFile }));
    const results = await scanBatch([input(item("a", "a.ts")), input(item("b", "b.ts"))]);
    expect(scanFile).toHaveBeenCalledTimes(2);
    expectOkWithFallback(results, 2);
  });
};

const abortedMembersTest = (): void => {
  it("marks members pi-scan-aborted and starts nothing once aborted", async () => {
    const controller = new AbortController();
    const spawn: PiSpawnFn = vi.fn(() => createFakeChild()); // never finishes
    const scanFile = fallbackByPath({});
    const scanBatch = createPiBatchScan(portsFor(spawn, { scanFile }));
    const pending = scanBatch([
      input(item("a"), controller.signal),
      input(item("b"), controller.signal),
    ]);
    await vi.waitFor(() => {
      expect(spawn).toHaveBeenCalled();
    });
    controller.abort();
    const results = await pending;
    expect(scanFile).not.toHaveBeenCalled();
    results.forEach((result) => {
      expect(result).toEqual({ status: "skipped", reason: "pi-scan-aborted" });
    });
  });
};

const preAbortedMemberTest = (): void => {
  it("a pre-aborted member is skipped without reaching scanFile", async () => {
    const controller = new AbortController();
    controller.abort();
    const spawn = spawnResponding(batchJsonl({ files: [{ file: 1, findings: [] }] }));
    const scanFile = fallbackByPath({
      "b.ts": { input: 20, output: 4, attempts: 1 },
    });
    const scanBatch = createPiBatchScan(portsFor(spawn, { scanFile }));
    const results = await scanBatch([
      input(item("a"), controller.signal),
      input(item("b", "b.ts")),
    ]);
    expect(spawn).not.toHaveBeenCalled();
    expect(scanFile).toHaveBeenCalledTimes(1);
    expect(results[0]).toEqual({
      status: "skipped",
      reason: "pi-scan-aborted",
    });
    expect(results[1]?.status).toBe("ok");
  });
};

describe("createPiBatchScan — package fallback", () => {
  uncoveredFileNumbersTest();
  accountingExampleTest();
  processFailureFallbackTest();
  unverifiableTest();
  abortedMembersTest();
  preAbortedMemberTest();
});
