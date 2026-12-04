import { readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

import { type IterationRecord, renderEvidence } from "./evidence.js";

const TEMPLATE_URL = new URL("evidence-template.md", import.meta.url);

const record = (overrides: Partial<IterationRecord> = {}): IterationRecord => ({
  label: "iter-2",
  date: "2026-10-14T00:00:00.000Z",
  productSha: "abc1234",
  threshold: 0.2,
  seed: 2301,
  syntheticFiles: 180,
  ossFiles: 12,
  ossIncluded: true,
  ossReason: "fetched and verified",
  trackedFiles: 192,
  gateModel: "gate-model",
  gateRun: "gate-run",
  gateSnapshot: "snap",
  gateBase: "gate-base",
  gateReleaseDate: "2026-10-07",
  gateBackend: "backend",
  gateDtype: "bf16",
  piModel: "pi-model",
  piDetector: "pi@1",
  piRevision: "rev",
  baselineCalls: 192,
  baselineAttempts: 193,
  baselineIn: 1000,
  baselineOut: 100,
  baselineFindings: 80,
  gatedCalls: 120,
  gatedAttempts: 121,
  gatedIn: 600,
  gatedOut: 60,
  gatedFindings: 79,
  notSelected: 72,
  filteredShare: 0.375,
  lostIds: ["f1", "f2", "f3"],
  lostInFiltered: 1,
  lostInChecked: 2,
  aucValue: 0.98765,
  gateCalls: 193,
  gateIn: 5000,
  gateOut: 400,
  gateErrors: 1,
  distRows: [
    {
      bucket: "sensitive",
      count: 80,
      min: 0.1,
      p25: 0.4,
      median: 0.6,
      p75: 0.8,
      max: 0.99,
    },
    {
      bucket: "oss",
      count: 0,
      min: Number.NaN,
      p25: Number.NaN,
      median: Number.NaN,
      p75: Number.NaN,
      max: Number.NaN,
    },
  ],
  sweepRows: [
    { threshold: 0.1, filtered: 10, lostFindings: 0, lostFiles: 0 },
    { threshold: 0.15, filtered: 20, lostFindings: 2, lostFiles: 1 },
  ],
  barTaken: true,
  ...overrides,
});

const render = async (
  latest: IterationRecord,
  iterations: readonly IterationRecord[] = [latest],
): Promise<string> =>
  renderEvidence(
    await readFile(TEMPLATE_URL, "utf8"),
    "generator-v9",
    "http://gate.test",
    iterations,
    latest,
  );

describe("renderEvidence", () => {
  it("fills the real template from the latest record without leftovers", async () => {
    const text = await render(record());
    expect(text).not.toContain("{{");
    expect(text).toContain("abc1234");
    expect(text).toContain("generator-v9");
    expect(text).toContain("http://gate.test");
    expect(text).toContain("0.988");
  });

  it("renders one table row per iteration, distribution bucket and sweep point", async () => {
    const first = record({
      label: "iter-1",
      barTaken: false,
      filteredShare: 0.1,
    });
    const second = record();
    const text = await render(second, [first, second]);
    expect(text).toContain(
      "| iter-1 | 0.2 | 192 | 72 (10.00 %) | 3 | 0.988 | NOT_TAKEN |",
    );
    expect(text).toContain(
      "| iter-2 | 0.2 | 192 | 72 (37.50 %) | 3 | 0.988 | TAKEN |",
    );
    expect(text).toContain(
      "| sensitive | 80 | 0.100 | 0.400 | 0.600 | 0.800 | 0.990 |",
    );
    expect(text).toContain("| 0.15 | 20 | 2 | 1 |");
  });

  it("prints n/a instead of non-finite numbers", async () => {
    const text = await render(
      record({ aucValue: Number.NaN, filteredShare: Number.NaN }),
    );
    expect(text).toContain("| oss | 0 | n/a | n/a | n/a | n/a | n/a |");
    expect(text).toContain("n/a | TAKEN |");
  });

  it("flips the marks with the OSS layer and the bar verdict", async () => {
    const taken = await render(record({ ossIncluded: true, barTaken: true }));
    expect(taken).toMatch(/включён в замер ✓/);
    expect(taken).toMatch(/только на синтетике —/);
    expect(taken).toMatch(/Планка ВЗЯТА ✓/);
    expect(taken).toMatch(/Планка НЕ ВЗЯТА —/);
    const missed = await render(
      record({ ossIncluded: false, barTaken: false }),
    );
    expect(missed).toMatch(/включён в замер —/);
    expect(missed).toMatch(/только на синтетике ✓/);
    expect(missed).toMatch(/Планка ВЗЯТА —/);
    expect(missed).toMatch(/Планка НЕ ВЗЯТА ✓/);
  });

  it("refuses a template with an unknown placeholder", () => {
    expect(() =>
      renderEvidence("{{LABEL}} {{UNKNOWN}}", "g", "u", [record()], record()),
    ).toThrow("evidence: unfilled placeholder left");
  });
});
