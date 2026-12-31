import { describe, expect, it } from "vitest";

import type { ApiFileRow } from "../../api/types.js";
import { summarizeTools } from "./tools-summary.js";

const testCase1 = (): void => {
  const input = {
    perStream: {
      agw: { checked: 1, skipped: 0, errors: 0 },
      oss: { checked: 1, skipped: 0, errors: 0 },
    },
    selected: ["agw", "oss"],
    now: NOW,
    status: "running" as const,
    sinceAt: NOW,
    totalFiles: 2,
  };
  expect(summarizeTools({ ...input, checkedByAll: 0 }).checkedByAll).toBe(0);
  expect(summarizeTools(input).checkedByAll).toBeUndefined();
};

const testCase2 = (): void => {
  const summary = summarizeTools({
    perStream: {
      oss: { checked: 26, skipped: 0, errors: 0 },
      agw: { checked: 0, skipped: 0, errors: 0 },
    },
    selected: ["agw", "oss"],
    now: NOW,
    status: "running",
    sinceAt: NOW - 10_000,
    totalFiles: 26,
  });
  expect(summary.lane("oss")?.status).toBe("done");
  expect(summary.lane("agw")?.status).toBe("waiting");
};

const testCase3 = (): void => {
  const summary = summarizeTools({
    perStream: {
      oss: { checked: 1, skipped: 0, errors: 0 },
      pi: { checked: 1, skipped: 0, errors: 0 },
      agw: { checked: 0, skipped: 0, errors: 1 },
    },
    selected: ["oss", "pi", "agw"],
    now: NOW,
    status: "running",
    sinceAt: NOW - 10_000,
    totalFiles: 26,
  });
  expect(summary.lanes.map((lane) => lane.stream)).toEqual(["agw", "pi", "oss"]);
};

const testCase4 = (): void => {
  const summary = summarizeTools({
    perStream: { pi: { checked: 0, skipped: 0, errors: 0 } },
    selected: ["pi"],
    now: NOW,
    status: "running",
    sinceAt: NOW - 240_000,
    totalFiles: 26,
  });
  expect(summary.lane("pi")?.status).toBe("stalled");
  expect(summary.hasStalledOrFailed).toBe(true);
};

const testCase5 = (): void => {
  const summary = summarizeTools({
    perStream: {
      oss: { checked: 26, skipped: 0, errors: 0 },
      agw: { checked: 0, skipped: 0, errors: 26 },
      pi: { checked: 1, skipped: 0, errors: 0 },
    },
    selected: ["agw", "pi", "oss"],
    now: NOW,
    status: "running",
    sinceAt: NOW - 10_000,
    totalFiles: 26,
  });
  expect(summary.settled).toBe(1);
  expect(summary.checkedByAll).toBeUndefined();
  expect(summary.lane("agw")?.status).toBe("failed");
  expect(summary.lane("agw")?.remaining).toBe(0);
  expect(summary.lane("pi")?.remaining).toBe(25);
};

const testCase6 = (): void => {
  const summary = summarizeTools({
    perStream: {
      oss: { checked: 10, skipped: 0, errors: 0 },
      agw: { checked: 5, skipped: 0, errors: 0 },
    },
    selected: ["agw", "oss"],
    now: NOW,
    status: "running",
    sinceAt: NOW - 10_000,
    totalFiles: 10,
    liveTotal: 26,
  });
  expect(summary.total).toBe(26);
  expect(summary.lane("oss")?.total).toBe(26);
  expect(summary.lane("agw")?.remaining).toBe(21);
};

const testCase7 = (): void => {
  const summary = summarizeTools({
    perStream: {
      oss: { checked: 26, skipped: 0, errors: 0 },
      agw: { checked: 0, skipped: 0, errors: 0 },
    },
    selected: ["agw", "oss"],
    now: NOW,
    status: "completed",
    sinceAt: NOW - 10_000,
    totalFiles: 26,
  });
  expect(summary.lane("oss")?.status).toBe("done");
  expect(summary.lane("agw")?.status).toBe("stopped-short");
  expect(summary.lane("agw")?.remaining).toBe(26);
};

const testCase8 = (): void => {
  const summary = summarizeTools({
    perStream: {
      agw: { checked: 0, skipped: 0, errors: 1 },
      pi: { checked: 0, skipped: 0, errors: 1 },
    },
    selected: ["agw", "pi"],
    now: NOW,
    status: "completed",
    sinceAt: NOW - 10_000,
    totalFiles: 1,
    fileRows: [
      {
        path: "both.ts",
        sha256: "a".repeat(64),
        verdict: "error",
        errorCode: "agw-auth",
        streams: { pi: "error", agw: "error" },
      },
    ],
  });
  expect(summary.lane("agw")?.dominantCode).toBe("agw-auth");
  expect(summary.lane("pi")?.dominantCode).toBeUndefined();
  expect(summary.lane("pi")?.reason).toBeUndefined();
};

const testCase9 = (): void => {
  const summary = summarizeTools({
    perStream: { agw: { checked: 0, skipped: 0, errors: 26 } },
    selected: ["agw"],
    now: NOW,
    status: "completed",
    sinceAt: NOW - 10_000,
    totalFiles: 26,
    fileRows: [errorRow("a.ts", "agw", "agw-auth")],
  });
  expect(summary.lane("agw")?.dominantCode).toBe("agw-auth");
  expect(summary.lane("agw")?.reason).toContain("may have been removed");
};

const testCase10 = (): void => {
  const summary = summarizeTools({
    perStream: { agw: { checked: 0, skipped: 0, errors: 1 } },
    selected: ["agw"],
    now: NOW,
    status: "completed",
    sinceAt: NOW - 10_000,
    totalFiles: 1,
    fileRows: [errorRow("a.ts", "agw", "agw-bogus")],
  });
  const reason = summary.lane("agw")?.reason ?? "";
  expect(reason).toContain("agw-bogus");
  expect(reason.match(/agw-bogus/g)).toHaveLength(1);
};

const NOW = 1_000_000;

const errorRow = (path: string, stream: string, code: string): ApiFileRow => ({
  path,
  sha256: "a".repeat(64),
  verdict: "error",
  errorCode: code,
  streams: { [stream]: "error", oss: "checked" },
});

describe("summarizeTools", () => {
  it("uses authoritative intersection and leaves legacy counts unknown", testCase1);

  it("reads a finished oss as done while the scan still runs", testCase2);

  it("orders lanes AGW, Pi, oss", testCase3);

  it("marks a Pi that never moved as stalled", testCase4);

  it("settles the overall to the slowest stream", testCase5);

  it("prefers the live total over the written rows mid-scan", testCase6);

  it("reads a short-settled lane as stopped short on a terminal scan", testCase7);

  it("attributes one code to its own stream across two errors", testCase8);

  it("names the dominant error with plain words", testCase9);

  it("names an unknown code once in the lane reason", testCase10);
});

describe("summarizeTools settled lane aging", () => {
  it.each([
    { checked: 4, errors: 0, expected: "done" },
    { checked: 0, errors: 4, expected: "failed" },
    { checked: 2, errors: 2, expected: "done-with-errors" },
  ])("preserves $expected without server gates", ({ checked, errors, expected }) => {
    const summary = summarizeTools({
      perStream: { agw: { checked, skipped: 0, errors } },
      selected: ["agw"],
      now: NOW,
      status: "running",
      sinceAt: NOW - 240_000,
      totalFiles: 4,
    });
    expect(summary.lane("agw")?.status).toBe(expected);
    expect(summary.lane("agw")?.idleMinutes).toBeUndefined();
  });
});

it.each(["skipped", "awaiting-finish", "retrying"] as const)(
  "keeps pending skips out of the panel and lane totals while %s",
  (state) => {
    const summary = summarizeTools({
      perStream: { pi: { checked: 16, skipped: 44, errors: 0 } },
      gates: { pi: { state, pendingFiles: 44, errors: 0 } },
      selected: ["pi"],
      now: NOW,
      status: "running",
      sinceAt: NOW,
      totalFiles: 60,
    });
    expect(summary.settled).toBe(16);
    expect(summary.lane("pi")).toMatchObject({ settled: 16, remaining: 44, skipped: 0 });
  },
);

it("excludes a skipped stream while another advances", () => {
  const summary = summarizeTools({
    perStream: {
      oss: { checked: 0, skipped: 200, errors: 0 },
      pi: { checked: 40, skipped: 0, errors: 0 },
    },
    gates: { oss: { state: "skipped", pendingFiles: 200, errors: 0 } },
    selected: ["oss", "pi"],
    now: NOW,
    status: "running",
    sinceAt: NOW,
    totalFiles: 200,
  });
  expect(summary.settled).toBe(40);
  expect(summary.lane("oss")?.word).toBe("skipped");
});

it("does not count a missing selected lane as settled unless explicitly skipped", () => {
  const input = {
    perStream: { oss: { checked: 26, skipped: 0, errors: 0 } },
    selected: ["oss", "pi"],
    now: NOW,
    status: "running" as const,
    sinceAt: NOW,
    totalFiles: 26,
  };
  const summary = summarizeTools(input);
  expect(summary.lane("pi")?.remaining).toBe(26);
  expect(summary.settled).toBe(0);
  expect(
    summarizeTools({
      ...input,
      gates: { pi: { state: "skipped", errors: 0, pendingFiles: 26 } },
    }).settled,
  ).toBe(26);
  expect(
    summarizeTools({
      ...input,
      gates: { pi: { state: "retrying", activeRetry: true, errors: 0, pendingFiles: 26 } },
    }).settled,
  ).toBe(0);
});
