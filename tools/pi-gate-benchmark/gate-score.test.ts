import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { PI_GATE_CATEGORIES } from "@codescan/detectors";
import { describe, expect, it } from "vitest";

import { scoreCorpus } from "./gate-score.js";

describe("gate benchmark accounting", () => {
  it.each([false, true])(
    "counts failed HTTP attempts (retry succeeds=%s)",
    async (succeed) => {
      const dir = await mkdtemp(join(tmpdir(), "gate-accounting-"));
      await writeFile(join(dir, "a.ts"), "synthetic corpus");
      let requests = 0;
      const server = createServer((request, response) => {
        request.resume();
        requests += 1;
        if (succeed && requests === 2) {
          response.setHeader("content-type", "application/json");
          response.end(
            JSON.stringify({
              answers: Object.fromEntries(
                PI_GATE_CATEGORIES.map((category) => [category, { noul: 0.2 }]),
              ),
              usage: { input_tokens: 10, output_tokens: 2 },
            }),
          );
        } else {
          response.writeHead(503);
          response.end("{}");
        }
      });
      await new Promise<void>((resolve) =>
        server.listen(0, "127.0.0.1", resolve),
      );
      const address = server.address();
      if (address === null || typeof address === "string")
        throw new Error("missing port");
      try {
        const result = await scoreCorpus(
          `http://127.0.0.1:${address.port}`,
          "synthetic",
          dir,
          ["a.ts"],
          1,
          () => undefined,
        );
        expect(requests).toBe(2);
        expect(result.calls).toBe(2);
        expect(result.errors).toBe(succeed ? 0 : 1);
        expect(result.unscored).toEqual(succeed ? [] : ["a.ts"]);
        expect(result.scores.get("a.ts")).toBe(succeed ? 0.2 : undefined);
      } finally {
        await new Promise<void>((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve())),
        );
        await rm(dir, { recursive: true, force: true });
      }
    },
  );
});
