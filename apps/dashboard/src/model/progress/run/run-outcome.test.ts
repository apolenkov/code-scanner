import { describe, expect, it } from "vitest";

import type { StreamCoverage } from "../../../api/types.js";
import { resolveRunOutcome } from "./run-outcome.js";

const testCase1 = (): void => {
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
};

const testCase2 = (): void => {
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
};

const testCase3 = (): void => {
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
};

const testCase4 = (): void => {
  const outcome = resolveRunOutcome({
    status: "completed",
    coverage: {},
    totalFiles: 1284,
  });
  expect(outcome.kind).toBe("completed");
  expect(outcome.headline).toBe("✓ Completed");
};

const testCase5 = (): void => {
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
};

const testCase6 = (): void => {
  const outcome = resolveRunOutcome({
    status: "completed",
    coverage: {},
    totalFiles: 1284,
    selected: ["oss"],
  });
  expect(outcome.kind).toBe("completed");
  expect(outcome.headline).toBe("✓ Completed");
};

const testCase7 = (): void => {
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
};

const testCase8 = (): void => {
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
};

const testCase9 = (): void => {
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
};

const testCase10 = (): void => {
  const outcome = resolveRunOutcome({
    status: "failed",
    coverage: {},
    totalFiles: 25,
  });
  expect(outcome.kind).toBe("failed");
  expect(outcome.glyph).toBe("✕");
};

const testCase11 = (): void => {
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
};

const completedAwaitingPi = (agw: StreamCoverage): Parameters<typeof resolveRunOutcome>[0] => ({
  status: "completed",
  coverage: {
    agw,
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

const testCase12 = (): void => {
  const outcome = resolveRunOutcome(completedAwaitingPi({ checked: 26, skipped: 0, errors: 0 }));
  expect(outcome.kind).not.toBe("completed");
  expect(outcome.headline).toContain("pi skipped");
  expect(outcome.headline).toContain("waiting");
};

const testCase13 = (): void => {
  const outcome = resolveRunOutcome(completedAwaitingPi({ checked: 26, skipped: 0, errors: 0 }));
  expect(outcome.glyph).toBe("⊘");
  expect(outcome.label).toBe("Completed — pi skipped");
  expect(outcome.headline).toBe("⊘ Completed — pi skipped (4 files waiting)");
  expect(outcome.headline).not.toContain("with errors");
};

const testCase14 = (): void => {
  const outcome = resolveRunOutcome(completedAwaitingPi({ checked: 25, skipped: 0, errors: 1 }));
  expect(outcome.kind).toBe("completed-with-errors");
  expect(outcome.headline).toContain("Completed with errors");
  expect(outcome.headline).toContain("pi skipped");
};

const testCase15 = (): void => {
  const outcome = resolveRunOutcome({
    status: "completed",
    coverage: {
      oss: { checked: 26, skipped: 0, errors: 0 },
    },
    totalFiles: 26,
    gates: { oss: { state: "ok", errors: 0, pendingFiles: 0 } },
  });
  expect(outcome.kind).toBe("completed");
};

describe("resolveRunOutcome", () => {
  it("reports Completed when every selected stream is clean", testCase1);

  it("reports Completed with errors when one stream failed but others checked", testCase2);

  it("reports Nothing was checked when no stream checked a file", testCase3);

  it("reports Completed without tool claims when coverage is empty", testCase4);

  it("reports Completed with errors when a selected stream never settled", testCase5);

  it("ignores selected streams absent from legacy empty coverage", testCase6);

  it("reports Skipped instead of Nothing was checked for all-skipped", testCase7);

  it("counts fallback errors as tool errors, not files", testCase8);

  it("reports Stopped with settled counts", testCase9);

  it("reports Failed for a crashed run", testCase10);

  it("reports Running instead of a percent", testCase11);
});

describe("resolveRunOutcome gate lanes", () => {
  it("never calls a scan with a skipped stream Completed", testCase12);

  it("reports Completed pi skipped without with-errors when clean", testCase13);

  it("keeps Completed with errors when a skipped lane also errored", testCase14);

  it("keeps clean Completed when every gate is ok", testCase15);
});

it("shows the unchecked count when a stopped stream still waits", () => {
  const outcome = resolveRunOutcome({
    status: "stopped-manual",
    totalFiles: 60,
    coverage: { acme: { checked: 16, skipped: 44, errors: 0 } },
    gates: { acme: { state: "retrying", pendingFiles: 44, errors: 0 } },
  });
  expect(outcome.headline).toContain("16 of 60 settled");
  expect(outcome.headline).toContain("44 unchecked");
});

it("uses singular nouns for a single tool and file", () => {
  expect(
    resolveRunOutcome({
      status: "completed",
      coverage: { oss: { checked: 1, skipped: 0, errors: 0 } },
      totalFiles: 1,
    }).headline,
  ).toBe("✓ Completed — 1 tool checked 1 file");
});

it("names a pending tool without counting settled files", () => {
  const gates = {
    oss: { state: "awaiting-finish", pendingTool: "gitleaks", pendingFiles: 0, errors: 0 },
  } as const;
  expect(
    resolveRunOutcome({ status: "completed", coverage: {}, totalFiles: 1, gates }).headline,
  ).toBe("⊘ Completed — gitleaks skipped");
});

it("reports live retry work even when the original scan completed", () => {
  const gates = {
    pi: { state: "retrying", activeRetry: true, pendingFiles: 45, errors: 0 },
  } as const;
  const coverage = { pi: { checked: 15, skipped: 0, errors: 0 } };
  expect(resolveRunOutcome({ status: "completed", coverage, totalFiles: 60, gates }).headline).toBe(
    "● Running — pi: 45 files remaining",
  );
});

it("does not count waiting skipped files as settled while running", () => {
  const gates = { pi: { state: "skipped", pendingFiles: 60, errors: 0 } } as const;
  const coverage = { pi: { checked: 0, skipped: 60, errors: 0 } };
  expect(resolveRunOutcome({ status: "running", coverage, totalFiles: 60, gates }).headline).toBe(
    "● Running — 0 of 60 settled",
  );
});

it("names a live tool even when another already settled the files", () => {
  expect(
    resolveRunOutcome({
      status: "completed",
      coverage: {},
      totalFiles: 1,
      gates: {
        oss: {
          state: "ok",
          activeRetry: true,
          pendingTool: "gitleaks",
          pendingFiles: 0,
          errors: 0,
        },
      },
    }).headline,
  ).toBe("● Running — gitleaks");
});

it("names the selected stream with no verdicts rather than inventing errors", () => {
  const result = resolveRunOutcome({
    status: "completed",
    totalFiles: 2,
    selected: ["agw", "oss"],
    coverage: {
      oss: { checked: 2, errors: 0, skipped: 0 },
      agw: { checked: 0, errors: 0, skipped: 0 },
    },
    gates: { agw: { state: "retrying", errors: 0, pendingFiles: 2 } },
  });
  expect(result.waiting).toBe(true);
  expect(result.headline).toContain("agw");
  expect(result.headline).toContain("2 files waiting");
  expect(result.headline).not.toContain("errors");
});

it("does not report a clean completion when one selected stream has no coverage entry", () => {
  const result = resolveRunOutcome({
    status: "completed",
    totalFiles: 2,
    selected: ["oss", "agw"],
    coverage: { oss: { checked: 2, errors: 0, skipped: 0 } },
  });
  expect(result.kind).toBe("completed-with-errors");
  expect(result.headline).toContain("agw coverage missing");
  expect(result.glyph).not.toBe("✓");
});

it("keeps incomplete legacy coverage unverified rather than asserting missing counts", () => {
  const result = resolveRunOutcome({
    status: "completed",
    legacySummary: true,
    totalFiles: 2,
    selected: ["oss", "agw"],
    coverage: { oss: { checked: 2, errors: 0, skipped: 0 } },
  });
  expect(result.kind).toBe("unverified");
  expect(result.headline).toContain("coverage unknown");
});

it.each(["running", "stopped-manual"] as const)(
  "keeps missing selected coverage unsettled in a %s run",
  (status) => {
    const outcome = resolveRunOutcome({
      status,
      totalFiles: 26,
      selected: ["oss", "pi"],
      coverage: { oss: { checked: 26, errors: 0, skipped: 0 } },
    });
    expect(outcome.headline).toContain("0 of 26 settled");
  },
);
