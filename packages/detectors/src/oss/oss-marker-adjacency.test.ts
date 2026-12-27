import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "vitest";

import { input, item, makeTmp } from "./oss-detector/detector-fixtures.fixture.js";
import { createOssDetector } from "./oss-detector/oss.detector.js";

const markersIn = async (markers: readonly string[], text: string) => {
  const repo = makeTmp();
  const path = "sample.txt";
  writeFileSync(join(repo, path), text);
  const detector = createOssDetector({
    repoRoot: repo,
    trackedPaths: new Set([path]),
    markers,
    tools: ["gitleaks"],
    workerCount: 0,
    tmpDir: makeTmp(),
  });
  try {
    const outcome = await detector.scan(input(item(path, text)));
    expect(outcome.status).toBe("ok");
    if (outcome.status !== "ok") throw new Error("expected marker findings");
    return outcome.findings
      .filter((finding) => finding.kind === "confidentiality-marker")
      .map((finding) => ({
        excerpt: finding.excerpt,
        line: finding.span?.startLine,
        rule: finding.ruleId,
      }));
  } finally {
    await detector.close();
  }
};

it.each([
  { markers: ["alpha", "!beta"], text: "alpha!beta", expected: ["alpha", "!beta"] },
  { markers: ["!beta"], text: "!beta!beta", expected: ["!beta", "!beta"] },
  { markers: ["alpha"], text: "alpha!alpha", expected: ["alpha", "alpha"] },
  {
    markers: ["конфиденциально", "!beta"],
    text: "конфиденциально!beta",
    expected: ["конфиденциально", "!beta"],
  },
  { markers: ["alpha", "!beta"], text: "alphabet alphaя alphá !betamax !betaя", expected: [] },
  {
    markers: ["!alpha", "!alpha beta"],
    text: "!alpha beta!alpha betax",
    expected: ["!alpha beta", "!alpha"],
  },
])(
  "detects adjacent complete marks without losing prefixes: $text",
  async ({ markers, text, expected }) => {
    const result = await markersIn(markers, text);
    expect(result.map(({ excerpt }) => excerpt)).toEqual(expected);
    expect(result.every(({ rule }) => rule === "corp-confidentiality-marker")).toBe(true);
  },
  90_000,
);

it("retains original lines when adjacent matches cross a line boundary", async () => {
  const result = await markersIn(["alpha", "!beta"], "alpha\n!beta!beta");
  expect(result).toEqual([
    { excerpt: "alpha", line: 1, rule: "corp-confidentiality-marker" },
    { excerpt: "!beta", line: 2, rule: "corp-confidentiality-marker" },
    { excerpt: "!beta", line: 2, rule: "corp-confidentiality-marker" },
  ]);
}, 90_000);

it("prefers one longest complete default mark in a mixed run", async () => {
  const result = await markersIn(
    [
      "trade secret",
      "trade secrets",
      "!beta",
      "коммерческая тайна",
      "коммерческая тайна и охраняемая законом",
    ],
    "trade secrets!beta\nКоммерческая тайна и охраняемая законом!beta",
  );
  expect(result.map(({ excerpt, line }) => [excerpt, line])).toEqual([
    ["trade secrets", 1],
    ["!beta", 1],
    ["Коммерческая тайна и охраняемая законом", 2],
    ["!beta", 2],
  ]);
}, 90_000);

it("preserves multiline marker spans inside an adjacent run", async () => {
  const result = await markersIn(["alpha beta", "!gamma"], "alpha\n beta!gamma");
  expect(result.map(({ excerpt, line }) => [excerpt, line])).toEqual([
    ["alpha\n beta", 1],
    ["!gamma", 2],
  ]);
}, 90_000);
