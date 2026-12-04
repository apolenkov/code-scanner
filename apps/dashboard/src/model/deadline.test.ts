import { afterEach, describe, expect, it } from "vitest";

import { deadlinePreview, nextDeadline } from "./deadline.js";

describe("nextDeadline", () => {
  it("returns today when the time is still ahead", () => {
    // Local-time semantics: build expectations in the same zone.
    const now = new Date(2026, 8, 22, 6, 30); // 06:30 local
    const deadline = nextDeadline("07:00", now);
    expect(deadline.getDate()).toBe(22);
    expect(deadline.getHours()).toBe(7);
    expect(deadline.getMinutes()).toBe(0);
  });

  it("rolls to tomorrow when the time already passed", () => {
    const now = new Date(2026, 8, 22, 23, 4); // 23:04 local
    const deadline = nextDeadline("07:00", now);
    expect(deadline.getDate()).toBe(23);
    expect(deadline.getHours()).toBe(7);
  });

  it("rolls to tomorrow at the exact boundary minute", () => {
    const now = new Date(2026, 8, 22, 7, 0);
    expect(nextDeadline("07:00", now).getDate()).toBe(23);
  });
});

describe("nextDeadline across DST", () => {
  const originalTz = process.env.TZ;
  afterEach(() => {
    if (originalTz === undefined) delete process.env.TZ;
    else process.env.TZ = originalTz;
  });
  const inNewYork = () => {
    process.env.TZ = "America/New_York";
  };

  it("keeps 07:00 local after the spring-forward night", () => {
    inNewYork();
    const at = nextDeadline("07:00", new Date(2026, 2, 7, 23, 0));
    expect([at.getDate(), at.getHours(), at.getMinutes()]).toEqual([8, 7, 0]);
  });

  it("keeps 07:00 local after the fall-back night", () => {
    inNewYork();
    const at = nextDeadline("07:00", new Date(2026, 9, 31, 23, 0));
    expect([at.getDate(), at.getHours(), at.getMinutes()]).toEqual([1, 7, 0]);
  });

  it("previews the resolved time for a nonexistent local time", () => {
    inNewYork();
    const preview = deadlinePreview("02:30", new Date(2026, 2, 7, 23, 0));
    expect(preview?.label).toBe("tomorrow 03:30");
  });
});

describe("deadlinePreview", () => {
  it("describes a tomorrow deadline with a duration", () => {
    const now = new Date(2026, 8, 22, 23, 4);
    const preview = deadlinePreview("07:00", now);
    expect(preview?.label).toBe("tomorrow 07:00");
    expect(preview?.inLabel).toBe("in 7 h 56 m");
  });

  it("describes a same-day deadline", () => {
    const now = new Date(2026, 8, 22, 5, 0);
    const preview = deadlinePreview("07:00", now);
    expect(preview?.label).toBe("today 07:00");
    expect(preview?.inLabel).toBe("in 2 h 0 m");
  });

  it("returns null for malformed input", () => {
    expect(deadlinePreview("tea time", new Date())).toBeNull();
    expect(deadlinePreview("25:99", new Date())).toBeNull();
  });
});
