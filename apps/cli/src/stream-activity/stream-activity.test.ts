import { describe, expect, it } from "vitest";

import { createActivityTracker } from "./stream-activity.js";

describe("createActivityTracker stream movement", () => {
  it("stamps only the stream whose triple changed", () => {
    const tracker = createActivityTracker();
    tracker.track(
      {
        agw: { checked: 1, skipped: 0, errors: 0 },
        pi: { checked: 0, skipped: 5, errors: 0 },
      },
      1000,
    );
    expect(
      tracker.track(
        {
          agw: { checked: 2, skipped: 0, errors: 0 },
          pi: { checked: 0, skipped: 5, errors: 0 },
        },
        2000,
      ),
    ).toEqual({ agw: 2000 });
  });

  it("treats skipped-to-checked rebalancing as movement", () => {
    const tracker = createActivityTracker();
    tracker.track({ agw: { checked: 1, skipped: 1, errors: 0 } }, 1000);
    expect(tracker.track({ agw: { checked: 2, skipped: 0, errors: 0 } }, 2000)).toEqual({
      agw: 2000,
    });
  });
});

describe("createActivityTracker baseline and keys", () => {
  it("sets no timestamp on first observation", () => {
    const tracker = createActivityTracker();
    expect(tracker.track({ pi: { checked: 0, skipped: 5, errors: 0 } }, 1000)).toEqual({});
  });

  it("tracks a __proto__ stream without losing the key", () => {
    const tracker = createActivityTracker();
    const first = Object.fromEntries([["__proto__", { checked: 1, skipped: 0, errors: 0 }]]);
    const second = Object.fromEntries([["__proto__", { checked: 2, skipped: 0, errors: 0 }]]);
    tracker.track(first, 1000);
    const activity = tracker.track(second, 2000);
    expect(Object.hasOwn(activity, "__proto__")).toBe(true);
    expect(Object.entries(activity)).toEqual([["__proto__", 2000]]);
  });

  it("keeps the timestamp when nothing changed", () => {
    const tracker = createActivityTracker();
    tracker.track({ agw: { checked: 1, skipped: 0, errors: 0 } }, 1000);
    tracker.track({ agw: { checked: 2, skipped: 0, errors: 0 } }, 2000);
    expect(tracker.track({ agw: { checked: 2, skipped: 0, errors: 0 } }, 3000)).toEqual({
      agw: 2000,
    });
  });
});
