import { describe, expect, it } from "vitest";

import type { GateDto } from "../../api/types.js";
import { canSkipStream, finishSkippedLabel, gateLaneOf, orderGateStreams } from "./gate-lanes.js";

const testCase4 = (): void => {
  const running = gate({ state: "running", pendingFiles: 3 });
  expect(skip(running, "running", false)).toBe(true);
  expect(skip(running, "running", true)).toBe(true);
  expect(skip(running, "completed", false)).toBe(false);
  expect(skip(gate({ state: "ok" }), "running", false)).toBe(false);
  expect(skip(gate({ state: "errors", errors: 1 }), "running", false)).toBe(false);
  expect(skip(gate({ state: "skipped" }), "running", false)).toBe(false);
};

const testCase5 = (): void => {
  const running = gate({ state: "running", pendingFiles: 3 });
  expect(
    canSkipStream({ gate: running, status: "running", stalled: false, interrupted: true }),
  ).toBe(false);
  expect(
    canSkipStream({ gate: running, status: "running", stalled: true, interrupted: true }),
  ).toBe(false);
};

const testCase1 = (): void => {
  expect(
    orderGateStreams(
      {
        zeta: gate({ state: "ok" }),
        pi: gate({ state: "ok" }),
        oss: gate({ state: "ok" }),
        agw: gate({ state: "ok" }),
      },
      ["zeta", "pi"],
    ),
  ).toEqual(["agw", "pi", "oss", "zeta"]);
};

const testCase2 = (): void => {
  expect(
    finishSkippedLabel({
      pi: gate({ state: "awaiting-finish", pendingFiles: 3 }),
    }),
  ).toBe("Finish skipped (pi: 3 files)");
};

const testCase3 = (): void => {
  expect(finishSkippedLabel({ oss: gate({ state: "ok" }) })).toBeUndefined();
  expect(finishSkippedLabel({})).toBeUndefined();
};

const gate = (overrides: Partial<GateDto> & { state: GateDto["state"] }): GateDto => ({
  errors: 0,
  pendingFiles: 0,
  ...overrides,
});

const laneWords = (): void => {
  expect(gateLaneOf("agw", gate({ state: "running", pendingFiles: 3 }), "running")).toMatchObject({
    glyph: "●",
    word: "running",
  });
  expect(gateLaneOf("oss", gate({ state: "ok" }), "completed")).toMatchObject({
    glyph: "✓",
    word: "ok",
  });
  expect(
    gateLaneOf("agw", gate({ state: "errors", errors: 2, pendingFiles: 2 }), "completed"),
  ).toMatchObject({ glyph: "!", word: "2 errors" });
  expect(gateLaneOf("pi", gate({ state: "skipped" }), "running")).toMatchObject({
    glyph: "⊘",
    word: "skipped",
  });
  expect(
    gateLaneOf("pi", gate({ state: "awaiting-finish", pendingFiles: 3 }), "completed"),
  ).toMatchObject({
    glyph: "⊘",
    word: "awaiting finish",
  });
};

const retryRounds = (): void => {
  expect(
    gateLaneOf("pi", gate({ state: "retrying", attempt: 2, maxAttempts: 3 }), "completed").word,
  ).toBe("retrying 2/3");
  expect(gateLaneOf("pi", gate({ state: "retrying" }), "completed").word).toBe("retrying");
};

const lastErrorWords = (): void => {
  const lane = gateLaneOf(
    "agw",
    gate({ state: "errors", errors: 1, lastError: "agw-auth" }),
    "completed",
  );
  expect(lane.detail).toContain("rejected the credentials");
  expect(lane.detail).not.toContain("agw-auth");
};

const streamNames = (): void => {
  const agw = gateLaneOf(
    "agw",
    gate({ state: "errors", errors: 1, lastError: "agw-auth" }),
    "completed",
  );
  expect(agw.detail).toMatch(/^Stream agw /);
  expect(agw.detail).not.toContain("Anonymization gateway");
  const pi = gateLaneOf(
    "pi",
    gate({ state: "errors", errors: 1, lastError: "pi-timeout" }),
    "completed",
  );
  expect(pi.detail).toMatch(/^Stream pi /);
  expect(pi.detail).not.toContain(" Pi ");
};

const retryOffers = (): void => {
  const failed = gate({ state: "errors", errors: 1, pendingFiles: 1 });
  expect(gateLaneOf("agw", failed, "completed").canRetry).toBe(true);
  expect(gateLaneOf("agw", failed, "running").canRetry).toBe(false);
  // An unread file is an error with nothing for a retry to pick up.
  expect(gateLaneOf("agw", gate({ state: "errors", errors: 1 }), "completed").canRetry).toBe(false);
  expect(gateLaneOf("pi", gate({ state: "awaiting-finish" }), "completed").canRetry).toBe(false);
  expect(
    gateLaneOf("oss", gate({ state: "retrying", errors: 1, pendingFiles: 1 }), "completed")
      .canRetry,
  ).toBe(false);
  expect(gateLaneOf("pi", gate({ state: "skipped" }), "running")).not.toHaveProperty("canUndo");
  expect(gateLaneOf("oss", gate({ state: "ok" }), "completed").canRetry).toBe(false);
};

describe("gateLaneOf", () => {
  it("words every state with its glyph", laneWords);
  it("counts retry rounds as retrying N/M", retryRounds);
  it("reads lastError in plain words, never the code", lastErrorWords);
  it("names the stream as the rest of the ui does", streamNames);
  it("offers retry only for errors on settled scans", retryOffers);
});

describe("orderGateStreams", () => {
  it("orders AGW, Pi, oss, then the rest alphabetically", testCase1);
});

const skip = (target: GateDto, status: "running" | "completed", stalled: boolean): boolean =>
  canSkipStream({ gate: target, status, stalled });

describe("canSkipStream", () => {
  it.each(["ok", "skipped", "awaiting-finish"] as const)(
    "rejects a stale stalled flag for %s",
    (state) => {
      expect(skip(gate({ state, pendingFiles: 3 }), "running", true)).toBe(false);
    },
  );

  it("allows skip only while the scan runs and the stream moves", testCase4);

  it("hides skip when the running scan lost its lease", testCase5);
});

describe("finishSkippedLabel", () => {
  it("names awaiting streams with their waiting files", testCase2);

  it("stays silent without awaiting streams", testCase3);
});

it("labels pending work on a stopped scan without implying a live retry", () => {
  expect(
    gateLaneOf("oss", gate({ state: "retrying", pendingFiles: 44 }), "stopped-manual").word,
  ).toBe("stopped");
});

it("names just the unfinished OSS tool", () => {
  const oss = {
    state: "awaiting-finish",
    pendingTool: "gitleaks",
    pendingFiles: 0,
    errors: 0,
  } as const;
  expect(finishSkippedLabel({ oss })).toBe("Finish skipped (gitleaks)");
});
