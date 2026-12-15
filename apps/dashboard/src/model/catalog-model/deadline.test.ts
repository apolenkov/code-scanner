import { afterEach, describe, expect, it, vi } from "vitest";

import { deadlinePreview, nextDeadline } from "./deadline.js";

const testCase1 = (): void => {
  // Local-time semantics: build expectations in the same zone.
  const now = new Date(2026, 8, 22, 6, 30); // 06:30 local
  const deadline = nextDeadline("07:00", now);
  expect(deadline.getDate()).toBe(22);
  expect(deadline.getHours()).toBe(7);
  expect(deadline.getMinutes()).toBe(0);
};

const testCase2 = (): void => {
  const now = new Date(2026, 8, 22, 23, 4); // 23:04 local
  const deadline = nextDeadline("07:00", now);
  expect(deadline.getDate()).toBe(23);
  expect(deadline.getHours()).toBe(7);
};

const testCase3 = (): void => {
  const now = new Date(2026, 8, 22, 7, 0);
  expect(nextDeadline("07:00", now).getDate()).toBe(23);
};

const testCase4 = (): void => {
  inNewYork();
  const at = nextDeadline("07:00", new Date(2026, 2, 7, 23, 0));
  expect([at.getDate(), at.getHours(), at.getMinutes()]).toEqual([8, 7, 0]);
};

const testCase5 = (): void => {
  inNewYork();
  const at = nextDeadline("07:00", new Date(2026, 9, 31, 23, 0));
  expect([at.getDate(), at.getHours(), at.getMinutes()]).toEqual([1, 7, 0]);
};

const testCase6 = (): void => {
  inNewYork();
  const preview = deadlinePreview("02:30", new Date(2026, 2, 7, 23, 0));
  expect(preview?.label).toBe("tomorrow 03:30");
};

const testCase7 = (): void => {
  const now = new Date(2026, 8, 22, 23, 4);
  const preview = deadlinePreview("07:00", now);
  expect(preview?.label).toBe("tomorrow 07:00");
  expect(preview?.inLabel).toBe("in 7 h 56 m");
};

const testCase8 = (): void => {
  const now = new Date(2026, 8, 22, 5, 0);
  const preview = deadlinePreview("07:00", now);
  expect(preview?.label).toBe("today 07:00");
  expect(preview?.inLabel).toBe("in 2 h 0 m");
};

const testCase9 = (): void => {
  expect(deadlinePreview("tea time", new Date())).toBeNull();
  expect(deadlinePreview("25:99", new Date())).toBeNull();
};

const inNewYork = (): void => {
  vi.stubEnv("TZ", "America/New_York");
};

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("nextDeadline", () => {
  it("returns today when the time is still ahead", testCase1);

  it("rolls to tomorrow when the time already passed", testCase2);

  it("rolls to tomorrow at the exact boundary minute", testCase3);
});

describe("nextDeadline across DST", () => {
  it("keeps 07:00 local after the spring-forward night", testCase4);

  it("keeps 07:00 local after the fall-back night", testCase5);

  it("previews the resolved time for a nonexistent local time", testCase6);
});

describe("deadlinePreview", () => {
  it("describes a tomorrow deadline with a duration", testCase7);

  it("describes a same-day deadline", testCase8);

  it("returns null for malformed input", testCase9);
});
