import { describe, expect, it } from "vitest";

import type { Detector } from "../../index.js";
import { batchStreamsOf } from "./scan-pack-plan.js";

describe("batchStreamsOf", () => {
  const plain: Detector = {
    id: "oss",
    version: "oss@test",
    scan: () => Promise.resolve({ status: "ok", findings: [] }),
  };
  const batching = {
    maxItemBytes: 1,
    maxBatchBytes: 2,
    scanBatch: () => Promise.resolve([]),
  };

  it("returns every stream declaring batching, in enabled order", () => {
    const agw: Detector = { ...plain, id: "agw", batching };
    const pi: Detector = { ...plain, id: "pi", batching };

    expect(batchStreamsOf([plain, agw, pi])).toEqual([
      { detector: agw, batching },
      { detector: pi, batching },
    ]);
    expect(batchStreamsOf([plain])).toEqual([]);
  });
});
