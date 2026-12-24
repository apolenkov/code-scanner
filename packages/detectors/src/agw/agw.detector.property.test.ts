import type { DetectorResult } from "@codescan/core";
import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";

import { createAgwDetector } from "./agw.detector.js";
import { AGW_ERROR_CODES } from "./agw-transport/agw.errors.js";

interface Reply {
  readonly status: number;
  readonly body: unknown;
}

const replyArb = fc.oneof(
  fc.record({
    status: fc.constantFrom(200, 202, 400, 401, 404, 429, 500),
    body: fc.jsonValue(),
  }),
  fc.constant(undefined),
);

const repliesArb = fc.array(replyArb, { minLength: 1, maxLength: 4 });
const sourceArb = fc.string({ maxLength: 40 });

const responsesFetch = (replies: readonly (Reply | undefined)[]): typeof fetch => {
  const calls = vi.fn();
  return () => {
    const call = calls.mock.calls.length;
    calls();
    const next = replies[call % replies.length];
    return next === undefined
      ? Promise.reject(new TypeError("network down"))
      : Promise.resolve(new Response(JSON.stringify(next.body), { status: next.status }));
  };
};

const scanWithReplies = async (
  replies: readonly (Reply | undefined)[],
  source: string,
): Promise<DetectorResult> => {
  const detector = createAgwDetector({
    baseUrl: "https://agw.example.invalid/v1",
    apiKey: "k",
    userId: "u",
    deadlineMs: 20,
    pollIntervalMs: 1,
    maxPolls: 3,
    fetchImpl: responsesFetch(replies),
  });
  return detector.scan({
    item: {
      path: "a.txt",
      absPath: "/repo/a.txt",
      sha256: "0".repeat(64),
      sizeBytes: source.length,
      text: source,
    },
    signal: new AbortController().signal,
  });
};

const expectShapedResult = (result: DetectorResult): void => {
  expect(["ok", "skipped", "error"]).toContain(result.status);
  // The verdict is shaped: a known code on error, findings on ok.
  // The port erases the type, so only these checks see a wrong shape —
  // the contract is a typed verdict, not a bare resolve.
  if (result.status === "error") {
    expect(AGW_ERROR_CODES).toContain(result.code);
  }
  if (result.status === "ok") {
    expect(Array.isArray(result.findings)).toBe(true);
  }
};

const contractTest = (): void => {
  it("resolves for any HTTP status, JSON body or rejected fetch", async () => {
    await fc.assert(
      fc.asyncProperty(repliesArb, sourceArb, async (replies, source) => {
        const result = await scanWithReplies(replies, source);
        expectShapedResult(result);
      }),
      { seed: 20_260_929, numRuns: 100 },
    );
  });
};

describe("agw detector: DetectorResult never throws", () => {
  contractTest();
});
