import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  readFullScanMark,
  staleFullScanNote,
  writeFullScanMark,
} from "./pi-full-scan-mark.js";

const DAY = 86_400_000;
const NOW = Date.parse("2026-10-06T00:00:00Z");

describe("staleFullScanNote", () => {
  it("warns when there is no mark", () => {
    expect(staleFullScanNote(NOW, undefined)).toMatch(/--no-cache/);
  });
  it("warns past 35 days, not at exactly 35", () => {
    expect(staleFullScanNote(NOW, NOW - 35 * DAY - 1)).toMatch(/35 days/);
    expect(staleFullScanNote(NOW, NOW - 35 * DAY)).toBeUndefined();
  });
  it("is quiet for a fresh or future mark", () => {
    expect(staleFullScanNote(NOW, NOW - DAY)).toBeUndefined();
    expect(staleFullScanNote(NOW, NOW + DAY)).toBeUndefined();
  });
  it("names the date and no more than one line", () => {
    const note = staleFullScanNote(NOW, NOW - 40 * DAY) ?? "";
    expect(note).toContain("2026-08-27");
    expect(note).not.toContain("\n");
  });
});

describe("full scan mark file", () => {
  it("round-trips with mode 0600", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mark-"));
    expect(await readFullScanMark(dir)).toBeUndefined();
    await writeFullScanMark(dir, NOW);
    expect(await readFullScanMark(dir)).toBe(NOW);
    const mode = (await stat(join(dir, "pi-full-scan.json"))).mode & 0o777;
    expect(mode).toBe(0o600);
  });
  it("reads a corrupt file as no mark", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mark-"));
    await writeFile(join(dir, "pi-full-scan.json"), "{nope");
    expect(await readFullScanMark(dir)).toBeUndefined();
    await writeFile(join(dir, "pi-full-scan.json"), '{"at":"x"}');
    expect(await readFullScanMark(dir)).toBeUndefined();
    expect(await readFile(join(dir, "pi-full-scan.json"), "utf8")).toBeTruthy();
  });
});
