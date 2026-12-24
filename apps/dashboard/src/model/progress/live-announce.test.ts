import { describe, expect, it } from "vitest";

import { nextAnnouncement } from "./live-announce.js";

const testCase1 = (): void => {
  const next = nextAnnouncement({
    prev: { text: "", at: 0 },
    candidate: "10 of 100 files, running",
    now: 1000,
    urgent: false,
  });
  expect(next).toEqual({ text: "10 of 100 files, running", at: 1000 });
};

const testCase2 = (): void => {
  const first = { text: "10 of 100 files", at: 1000 };
  const held = nextAnnouncement({
    prev: first,
    candidate: "11 of 100 files, running",
    now: 2000,
    urgent: false,
  });
  expect(held).toEqual(first);
  const flushed = nextAnnouncement({
    prev: first,
    candidate: "11 of 100 files, running",
    now: 1000 + THROTTLE_MS,
    urgent: false,
  });
  expect(flushed).toEqual({ text: "11 of 100 files, running", at: 1000 + THROTTLE_MS });
};

const testCase3 = (): void => {
  const first = { text: "10 of 100 files", at: 1000 };
  const next = nextAnnouncement({
    prev: first,
    candidate: "scan completed",
    now: 2000,
    urgent: true,
  });
  expect(next).toEqual({ text: "scan completed", at: 2000 });
};

const testCase4 = (): void => {
  const first = { text: "same", at: 1000 };
  expect(nextAnnouncement({ prev: first, candidate: "same", now: 1100, urgent: true })).toEqual(
    first,
  );
  expect(nextAnnouncement({ prev: first, candidate: "same", now: 1100, urgent: false })).toEqual(
    first,
  );
};

const THROTTLE_MS = 10_000;

describe("nextAnnouncement", () => {
  it("announces the first message immediately", testCase1);

  it("throttles routine updates and releases after the window", testCase2);

  it("lets urgent events through immediately", testCase3);

  it("keeps unchanged text even when throttled or urgent", testCase4);
});
