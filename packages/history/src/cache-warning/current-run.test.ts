import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "vitest";

import { openHistory } from "../index.js";
import { testClock } from "../stream-state/test-clock.fixture.js";

it("observes a foreign live lease before scan creation and respects release and expiry", () => {
  const root = mkdtempSync(join(tmpdir(), "codescan-current-run-"));
  const path = join(root, "history.db");
  const clock = testClock(100);
  const writer = openHistory(path, { now: clock.now });
  const reader = openHistory(path, { now: clock.now });
  try {
    expect(reader.currentRun()).toBeUndefined();
    expect(writer.acquireRun("new-scan", "owner", 10)).toBe("owner");
    expect(reader.getScan("new-scan")).toBeUndefined();
    expect(reader.currentRun()).toEqual({ scanId: "new-scan" });
    clock.set(110);
    expect(reader.currentRun(10)).toEqual({ scanId: "new-scan" });
    clock.set(111);
    expect(reader.currentRun(10)).toBeUndefined();
    expect(reader.currentRun()).toEqual({ scanId: "new-scan" });
    writer.releaseRun("owner");
    expect(reader.currentRun()).toBeUndefined();
  } finally {
    reader.close();
    writer.close();
    rmSync(root, { recursive: true, force: true });
  }
});
