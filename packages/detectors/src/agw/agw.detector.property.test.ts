import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { createAgwDetector } from "./agw.detector.js";
import { AGW_ERROR_CODES } from "./agw.errors.js";

describe("agw detector: DetectorResult never throws", () => {
  it("resolves for any HTTP status, JSON body or rejected fetch", async () => {
    const reply = fc.oneof(
      fc.record({
        status: fc.constantFrom(200, 202, 400, 401, 404, 429, 500),
        body: fc.jsonValue(),
      }),
      fc.constant(undefined),
    );
    await fc.assert(
      fc.asyncProperty(
        fc.array(reply, { minLength: 1, maxLength: 4 }),
        fc.string({ maxLength: 40 }),
        async (replies, source) => {
          let call = 0;
          const fetchImpl = ((): Promise<Response> => {
            const next = replies[call++ % replies.length];
            return next === undefined
              ? Promise.reject(new TypeError("network down"))
              : Promise.resolve(
                  new Response(JSON.stringify(next.body), {
                    status: next.status,
                  }),
                );
          }) as typeof fetch;
          const detector = createAgwDetector({
            baseUrl: "https://agw.example.invalid/v1",
            apiKey: "k",
            userId: "u",
            deadlineMs: 20,
            pollIntervalMs: 1,
            maxPolls: 3,
            fetchImpl,
          });
          const result = await detector.scan({
            item: {
              path: "a.txt",
              absPath: "/repo/a.txt",
              sha256: "0".repeat(64),
              sizeBytes: source.length,
              text: source,
            },
            signal: new AbortController().signal,
          });
          expect(["ok", "skipped", "error"]).toContain(result.status);
          // The verdict is shaped: a known code on error, findings on ok.
          // The port erases the type, so only these checks see a wrong
          // shape — the contract is a typed verdict, not a bare resolve.
          if (result.status === "error") {
            expect(AGW_ERROR_CODES).toContain(result.code);
          }
          if (result.status === "ok") {
            expect(Array.isArray(result.findings)).toBe(true);
          }
        },
      ),
      { seed: 20_260_929, numRuns: 100 },
    );
  });
});
