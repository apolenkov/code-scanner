import { describe, expect, it } from "vitest";

import type { GateDto } from "../api/types.js";
import {
  canSkipStream,
  finishSkippedLabel,
  gateLaneOf,
  orderGateStreams,
} from "./gate-lanes.js";

const gate = (
  overrides: Partial<GateDto> & { state: GateDto["state"] },
): GateDto => ({
  errors: 0,
  pendingFiles: 0,
  ...overrides,
});

describe("gateLaneOf", () => {
  it("words every state with its glyph", () => {
    expect(
      gateLaneOf("agw", gate({ state: "running", pendingFiles: 3 }), "running"),
    ).toMatchObject({
      glyph: "●",
      word: "running",
    });
    expect(gateLaneOf("oss", gate({ state: "ok" }), "completed")).toMatchObject(
      {
        glyph: "✓",
        word: "ok",
      },
    );
    expect(
      gateLaneOf(
        "agw",
        gate({ state: "errors", errors: 2, pendingFiles: 2 }),
        "completed",
      ),
    ).toMatchObject({ glyph: "!", word: "2 errors" });
    expect(
      gateLaneOf("pi", gate({ state: "skipped" }), "running"),
    ).toMatchObject({
      glyph: "⊘",
      word: "skipped",
    });
    expect(
      gateLaneOf(
        "pi",
        gate({ state: "awaiting-finish", pendingFiles: 3 }),
        "completed",
      ),
    ).toMatchObject({
      glyph: "⊘",
      word: "awaiting finish",
    });
  });

  it("counts retry rounds as retrying N/M", () => {
    expect(
      gateLaneOf(
        "pi",
        gate({ state: "retrying", attempt: 2, maxAttempts: 3 }),
        "completed",
      ).word,
    ).toBe("retrying 2/3");
    expect(
      gateLaneOf("pi", gate({ state: "retrying" }), "completed").word,
    ).toBe("retrying");
  });

  it("reads lastError in plain words, never the code", () => {
    const lane = gateLaneOf(
      "agw",
      gate({ state: "errors", errors: 1, lastError: "agw-auth" }),
      "completed",
    );
    expect(lane.detail).toContain("rejected the credentials");
    expect(lane.detail).not.toContain("agw-auth");
  });

  it("names the stream as the rest of the ui does", () => {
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
  });

  it("offers retry only for errors on settled scans", () => {
    const failed = gate({ state: "errors", errors: 1, pendingFiles: 1 });
    expect(gateLaneOf("agw", failed, "completed").canRetry).toBe(true);
    expect(gateLaneOf("agw", failed, "running").canRetry).toBe(false);
    // An unread file is an error with nothing for a retry to pick up.
    expect(
      gateLaneOf("agw", gate({ state: "errors", errors: 1 }), "completed")
        .canRetry,
    ).toBe(false);
    expect(
      gateLaneOf("pi", gate({ state: "awaiting-finish" }), "completed")
        .canRetry,
    ).toBe(false);
    expect(
      gateLaneOf(
        "oss",
        gate({ state: "retrying", errors: 1, pendingFiles: 1 }),
        "completed",
      ).canRetry,
    ).toBe(false);
    expect(
      gateLaneOf("pi", gate({ state: "skipped" }), "running"),
    ).not.toHaveProperty("canUndo");
    expect(gateLaneOf("oss", gate({ state: "ok" }), "completed").canRetry).toBe(
      false,
    );
  });
});

describe("orderGateStreams", () => {
  it("orders AGW, Pi, oss, then the rest alphabetically", () => {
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
  });
});

describe("canSkipStream", () => {
  it.each(["ok", "skipped", "awaiting-finish"] as const)(
    "rejects a stale stalled flag for %s",
    (state) => {
      expect(
        canSkipStream(gate({ state, pendingFiles: 3 }), "running", true),
      ).toBe(false);
    },
  );

  it("allows skip only while the scan runs and the stream moves", () => {
    const running = gate({ state: "running", pendingFiles: 3 });
    expect(canSkipStream(running, "running", false)).toBe(true);
    expect(canSkipStream(running, "running", true)).toBe(true);
    expect(canSkipStream(running, "completed", false)).toBe(false);
    expect(canSkipStream(gate({ state: "ok" }), "running", false)).toBe(false);
    expect(
      canSkipStream(gate({ state: "errors", errors: 1 }), "running", false),
    ).toBe(false);
    expect(canSkipStream(gate({ state: "skipped" }), "running", false)).toBe(
      false,
    );
  });

  it("hides skip when the running scan lost its lease", () => {
    const running = gate({ state: "running", pendingFiles: 3 });
    expect(canSkipStream(running, "running", false, true)).toBe(false);
    expect(canSkipStream(running, "running", true, true)).toBe(false);
  });
});

describe("finishSkippedLabel", () => {
  it("names awaiting streams with their waiting files", () => {
    expect(
      finishSkippedLabel({
        pi: gate({ state: "awaiting-finish", pendingFiles: 3 }),
      }),
    ).toBe("Finish skipped (pi: 3 files)");
  });

  it("stays silent without awaiting streams", () => {
    expect(finishSkippedLabel({ oss: gate({ state: "ok" }) })).toBeUndefined();
    expect(finishSkippedLabel({})).toBeUndefined();
  });
});
