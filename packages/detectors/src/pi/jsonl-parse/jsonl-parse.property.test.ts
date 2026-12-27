import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { parsePiJsonl } from "./jsonl-parse.js";

describe("parsePiJsonl properties", () => {
  it("yields a message or undefined for arbitrary lines, never throws", async () => {
    const line = fc.oneof(
      fc.jsonValue().map((value) => JSON.stringify(value)),
      fc.string(),
    );
    await expect(
      fc.assert(
        fc.property(fc.array(line), (lines) => {
          const message = parsePiJsonl(lines.join("\n"));
          return (
            message === undefined ||
            (typeof message.text === "string" &&
              Number.isFinite(message.usage.input) &&
              Number.isFinite(message.usage.output))
          );
        }),
        { seed: 20_260_929, numRuns: 300 },
      ),
    ).resolves.toBeUndefined();
  });
});
