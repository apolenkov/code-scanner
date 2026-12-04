import { describe, expect, it } from "vitest";

import { nextAnnouncement } from "./live-announce.js";

// Mirrors the model's throttle window (kept local: the constant is private).
const THROTTLE_MS = 10_000;

describe("nextAnnouncement", () => {
  it("announces the first message immediately", () => {
    const next = nextAnnouncement(
      { text: "", at: 0 },
      "10 of 100 files, running",
      1000,
      false,
    );
    expect(next.text).toBe("10 of 100 files, running");
  });

  it("throttles routine updates to one per 10 seconds", () => {
    const first = { text: "10 of 100 files, running", at: 1000 };
    const held = nextAnnouncement(
      first,
      "11 of 100 files, running",
      2000,
      false,
    );
    expect(held).toBe(first);
    const flushed = nextAnnouncement(
      first,
      "11 of 100 files, running",
      1000 + THROTTLE_MS,
      false,
    );
    expect(flushed.text).toBe("11 of 100 files, running");
  });

  it("lets urgent events through without waiting", () => {
    const first = { text: "10 of 100 files, running", at: 1000 };
    const next = nextAnnouncement(first, "scan completed", 2000, true);
    expect(next.text).toBe("scan completed");
  });
});
