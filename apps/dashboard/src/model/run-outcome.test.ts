import { describe, expect, it } from "vitest";

import { resolveRunOutcome } from "./run-outcome.js";

describe("resolveRunOutcome", () => {
  it("reports Completed when every selected stream is clean", () => {
    const outcome = resolveRunOutcome({
      status: "completed",
      coverage: {
        agw: { checked: 26, skipped: 0, errors: 0 },
        pi: { checked: 26, skipped: 0, errors: 0 },
        oss: { checked: 26, skipped: 0, errors: 0 },
      },
      totalFiles: 26,
    });
    expect(outcome.kind).toBe("completed");
    expect(outcome.glyph).toBe("✓");
    expect(outcome.headline).toContain("Completed");
  });

  it("reports Completed with errors when one stream failed but others checked", () => {
    const outcome = resolveRunOutcome({
      status: "completed",
      coverage: {
        agw: { checked: 0, skipped: 0, errors: 26 },
        pi: { checked: 1, skipped: 0, errors: 0 },
        oss: { checked: 26, skipped: 0, errors: 0 },
      },
      totalFiles: 26,
      primaryError: "AGW could not sign in (26 files)",
    });
    expect(outcome.kind).toBe("completed-with-errors");
    expect(outcome.glyph).toBe("▲");
    expect(outcome.headline).toContain("Completed with errors");
    expect(outcome.headline).toContain("AGW could not sign in");
  });

  it("reports Nothing was checked when no stream checked a file", () => {
    const outcome = resolveRunOutcome({
      status: "completed",
      coverage: {
        agw: { checked: 0, skipped: 0, errors: 26 },
      },
      totalFiles: 26,
      primaryError: "AGW could not sign in (26 files)",
    });
    expect(outcome.kind).toBe("nothing-checked");
    expect(outcome.headline).toContain("Nothing was checked");
  });

  it("reports Completed without tool claims when coverage is empty", () => {
    const outcome = resolveRunOutcome({
      status: "completed",
      coverage: {},
      totalFiles: 1284,
    });
    expect(outcome.kind).toBe("completed");
    expect(outcome.headline).toBe("✓ Completed");
  });

  it("reports Completed with errors when a selected stream never settled", () => {
    const outcome = resolveRunOutcome({
      status: "completed",
      coverage: {
        agw: { checked: 0, skipped: 0, errors: 0 },
        oss: { checked: 26, skipped: 0, errors: 0 },
      },
      totalFiles: 26,
      selected: ["agw", "oss"],
    });
    expect(outcome.kind).toBe("completed-with-errors");
    expect(outcome.headline).toContain("agw never settled 26 files");
  });

  it("ignores selected streams absent from legacy empty coverage", () => {
    const outcome = resolveRunOutcome({
      status: "completed",
      coverage: {},
      totalFiles: 1284,
      selected: ["oss"],
    });
    expect(outcome.kind).toBe("completed");
    expect(outcome.headline).toBe("✓ Completed");
  });

  it("reports Skipped instead of Nothing was checked for all-skipped", () => {
    const outcome = resolveRunOutcome({
      status: "completed",
      coverage: {
        oss: { checked: 0, skipped: 26, errors: 0 },
      },
      totalFiles: 26,
    });
    expect(outcome.kind).toBe("skipped");
    expect(outcome.glyph).toBe("⊘");
    expect(outcome.headline).toContain("Skipped");
    expect(outcome.headline).toContain("26 files");
    expect(outcome.headline).not.toContain("Nothing was checked");
  });

  it("counts fallback errors as tool errors, not files", () => {
    const outcome = resolveRunOutcome({
      status: "completed",
      coverage: {
        agw: { checked: 25, skipped: 0, errors: 1 },
        oss: { checked: 26, skipped: 0, errors: 0 },
      },
      totalFiles: 26,
    });
    expect(outcome.kind).toBe("completed-with-errors");
    expect(outcome.headline).toContain("1 tool error");
    expect(outcome.headline).not.toContain("files with errors");
  });

  it("reports Stopped with settled counts", () => {
    const outcome = resolveRunOutcome({
      status: "stopped-manual",
      coverage: {
        oss: { checked: 12, skipped: 0, errors: 0 },
        pi: { checked: 5, skipped: 0, errors: 0 },
      },
      totalFiles: 25,
    });
    expect(outcome.kind).toBe("stopped");
    expect(outcome.headline).toContain("Stopped");
    expect(outcome.headline).toContain("settled");
  });

  it("reports Failed for a crashed run", () => {
    const outcome = resolveRunOutcome({
      status: "failed",
      coverage: {},
      totalFiles: 25,
    });
    expect(outcome.kind).toBe("failed");
    expect(outcome.glyph).toBe("✕");
  });

  it("reports Running instead of a percent", () => {
    const outcome = resolveRunOutcome({
      status: "running",
      coverage: {
        oss: { checked: 26, skipped: 0, errors: 0 },
        agw: { checked: 0, skipped: 0, errors: 5 },
      },
      totalFiles: 26,
    });
    expect(outcome.kind).toBe("running");
    expect(outcome.headline).not.toContain("%");
  });
});

describe("resolveRunOutcome gate lanes", () => {
  it("never calls a scan with a skipped stream Completed", () => {
    const outcome = resolveRunOutcome({
      status: "completed",
      coverage: {
        agw: { checked: 26, skipped: 0, errors: 0 },
        pi: { checked: 0, skipped: 0, errors: 0 },
        oss: { checked: 26, skipped: 0, errors: 0 },
      },
      totalFiles: 26,
      gates: {
        agw: { state: "ok", errors: 0, pendingFiles: 0 },
        pi: { state: "awaiting-finish", errors: 0, pendingFiles: 4 },
        oss: { state: "ok", errors: 0, pendingFiles: 0 },
      },
    });
    expect(outcome.kind).not.toBe("completed");
    expect(outcome.headline).toContain("pi skipped");
    expect(outcome.headline).toContain("waiting");
  });

  it("reports Completed pi skipped without with-errors when clean", () => {
    const outcome = resolveRunOutcome({
      status: "completed",
      coverage: {
        agw: { checked: 26, skipped: 0, errors: 0 },
        pi: { checked: 0, skipped: 0, errors: 0 },
        oss: { checked: 26, skipped: 0, errors: 0 },
      },
      totalFiles: 26,
      gates: {
        agw: { state: "ok", errors: 0, pendingFiles: 0 },
        pi: { state: "awaiting-finish", errors: 0, pendingFiles: 4 },
        oss: { state: "ok", errors: 0, pendingFiles: 0 },
      },
    });
    expect(outcome.glyph).toBe("⊘");
    expect(outcome.label).toBe("Completed — pi skipped");
    expect(outcome.headline).toBe("⊘ Completed — pi skipped (4 files waiting)");
    expect(outcome.headline).not.toContain("with errors");
  });

  it("keeps Completed with errors when a skipped lane also errored", () => {
    const outcome = resolveRunOutcome({
      status: "completed",
      coverage: {
        agw: { checked: 25, skipped: 0, errors: 1 },
        pi: { checked: 0, skipped: 0, errors: 0 },
        oss: { checked: 26, skipped: 0, errors: 0 },
      },
      totalFiles: 26,
      gates: {
        agw: { state: "ok", errors: 0, pendingFiles: 0 },
        pi: { state: "awaiting-finish", errors: 0, pendingFiles: 4 },
        oss: { state: "ok", errors: 0, pendingFiles: 0 },
      },
    });
    expect(outcome.kind).toBe("completed-with-errors");
    expect(outcome.headline).toContain("Completed with errors");
    expect(outcome.headline).toContain("pi skipped");
  });

  it("keeps clean Completed when every gate is ok", () => {
    const outcome = resolveRunOutcome({
      status: "completed",
      coverage: {
        oss: { checked: 26, skipped: 0, errors: 0 },
      },
      totalFiles: 26,
      gates: { oss: { state: "ok", errors: 0, pendingFiles: 0 } },
    });
    expect(outcome.kind).toBe("completed");
  });
});
