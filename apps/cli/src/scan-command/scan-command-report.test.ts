import {
  access,
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { FileVerdict, Finding, RawFindingInput } from "@codescan/core";
import type { HistoryFileRow, HistoryStore, ScanRecord } from "@codescan/history";
import { afterEach, describe, expect, it } from "vitest";

import type { ScanArgs } from "../args/args.js";
import { setField } from "../test-utils/scan/mutable-fixture.js";
import {
  cleanupFixtures,
  git,
  ioOf,
  makeRepo,
  PI_SECTION,
  REAL_SCAN_TIMEOUT_MS,
  roots,
  scanArgs,
  setHistoryPath,
} from "../test-utils/scan/scan-command.fixture.js";
import {
  detectorControls,
  detectorFindings,
  historyControls,
  historyPath,
  preflightGate,
  reportPathRace,
} from "../test-utils/scan/scan-command-mocks.fixture.js";
import { openHistory, runScanCommand } from "../test-utils/scan/scan-command-runtime.fixture.js";

/** Repo-relative paths the run actually discovered (findings.json). */
const scannedPaths = async (outDir: string): Promise<readonly string[]> => {
  const doc = JSON.parse(await readFile(join(outDir, "findings.json"), "utf8")) as {
    files: readonly { path: string }[];
  };
  return doc.files.map((file) => file.path);
};

afterEach(cleanupFixtures);

describe("runScanCommand: report-dir boundary", () => {
  it("rejects an existing --out dir inside the repo", async () => {
    const { repo } = await makeRepo();
    setHistoryPath(repo);
    const outDir = join(repo, "report");
    await expect(runScanCommand(scanArgs(repo, outDir), ioOf())).rejects.toThrow(
      "report directory must be outside the scan target",
    );
    await expect(access(join(outDir, "findings.json"))).rejects.toThrow();
  });

  it("rejects a nested non-existing --out before creating any parent", async () => {
    const { repo } = await makeRepo();
    setHistoryPath(repo);
    const parent = join(repo, "reports");
    const outDir = join(parent, "2026", "run");

    await expect(runScanCommand(scanArgs(repo, outDir), ioOf())).rejects.toThrow(
      "report directory must be outside the scan target",
    );
    await expect(access(parent)).rejects.toThrow();
  });
});

describe("runScanCommand: report-dir target boundary", () => {
  it("rejects the scan target itself as the report directory", async () => {
    const { repo } = await makeRepo();
    setHistoryPath(repo);

    await expect(runScanCommand(scanArgs(repo, repo), ioOf())).rejects.toThrow(
      "report directory must be outside the scan target",
    );
    await expect(access(join(repo, "findings.json"))).rejects.toThrow();
  });

  it("rejects an --out dir that is an ancestor of the scan target", async () => {
    const { root, repo } = await makeRepo();
    setHistoryPath(repo);

    // An ancestor report dir makes every tracked file sit inside --out, so
    // the file filter would drop the whole set and the scan would report a
    // clean zero-file run.
    await expect(runScanCommand(scanArgs(repo, root), ioOf())).rejects.toThrow(
      "report directory must be outside the scan target",
    );
  });
});

describe("runScanCommand: report-dir sibling and alias", () => {
  // Real composition + git: seconds on a loaded CI container, not ms.
  it(
    "scans every tracked file when --out is a same-prefix sibling",
    async () => {
      const { root, repo } = await makeRepo();
      setHistoryPath(repo);
      const outDir = join(root, "repo2");
      const code = await runScanCommand(scanArgs(repo, outDir), ioOf());
      expect(code).toBe(0);
      expect([...(await scannedPaths(outDir))].sort()).toEqual([
        "report/old.html",
        "report2/keep.txt",
        "src/a.ts",
      ]);
    },
    REAL_SCAN_TIMEOUT_MS,
  );
});

describe("runScanCommand: report-dir symlink aliases", () => {
  it("rejects in-target output when the scan target is a symlink alias", async () => {
    const { root, repo } = await makeRepo();
    setHistoryPath(repo);
    const alias = join(root, "repo-alias");
    await symlink(repo, alias, "dir");
    const outDir = join(repo, "new-report", "nested");

    await expect(runScanCommand(scanArgs(alias, outDir), ioOf())).rejects.toThrow(
      "report directory must be outside the scan target",
    );
    await expect(access(join(repo, "new-report"))).rejects.toThrow();
  });
});

describe("runScanCommand: report-dir symlink ancestors", () => {
  it("rejects output below an existing symlink ancestor inside the target", async () => {
    const { root, repo } = await makeRepo();
    setHistoryPath(repo);
    const targetParent = join(repo, "reports");
    await mkdir(targetParent);
    const alias = join(root, "report-alias");
    await symlink(targetParent, alias, "dir");
    const outDir = join(alias, "nested");

    await expect(runScanCommand(scanArgs(repo, outDir), ioOf())).rejects.toThrow(
      "report directory must be outside the scan target",
    );
    await expect(access(join(targetParent, "nested"))).rejects.toThrow();
  });
});

describe("runScanCommand: report-dir validation race", () => {
  it("rejects a report path redirected inside the target after validation", async () => {
    const { root, repo } = await makeRepo();
    setHistoryPath(repo);
    const parent = join(root, "report-race");
    const outDir = join(parent, "nested");
    setField(reportPathRace, "ancestor", parent);
    setField(reportPathRace, "target", repo);

    await expect(runScanCommand(scanArgs(repo, outDir), ioOf())).rejects.toThrow(
      "report directory must be outside the scan target",
    );
    await expect(access(join(outDir, "findings.json"))).rejects.toThrow();
  });
});

describe("runScanCommand: report-dir symlink resolution", () => {
  it("rejects a dangling output symlink before mkdir follows it", async () => {
    const { root, repo } = await makeRepo();
    setHistoryPath(repo);
    const targetParent = join(repo, "reports");
    await mkdir(targetParent);
    const alias = join(root, "future-report");
    await symlink(join(targetParent, "run"), alias, "dir");
    const outDir = join(alias, "nested");

    await expect(runScanCommand(scanArgs(repo, outDir), ioOf())).rejects.toThrow(
      "report directory contains an unresolved symlink",
    );
    await expect(access(join(targetParent, "run"))).rejects.toThrow();
  });

  it("rejects an output below a symlink loop before mkdir", async () => {
    const { root, repo } = await makeRepo();
    setHistoryPath(repo);
    const loop = join(root, "report-loop");
    await symlink(loop, loop, "dir");
    const outDir = join(loop, "nested");

    await expect(runScanCommand(scanArgs(repo, outDir), ioOf())).rejects.toMatchObject({
      code: "ELOOP",
    });
    await expect(access(outDir)).rejects.toThrow();
  });
});

describe("runScanCommand: report history close warning", () => {
  it("keeps the exit code and warns when closing the report history fails", async () => {
    const { root, repo } = await makeRepo();
    setHistoryPath(repo);
    setField(historyControls, "failCloseScope", "report");
    const io = ioOf();
    const code = await runScanCommand(scanArgs(repo, join(root, "out")), io);
    expect(code).toBe(0);
    expect(io.stderr.join("")).toMatch(
      /warning: closing scan resources failed: .*injected report\.close/,
    );
  });
});

describe("runScanCommand: default report directory", () => {
  it("keeps the default report directory beside the target", async () => {
    const { root, repo } = await makeRepo();
    setHistoryPath(repo);
    const args: ScanArgs = {
      command: "scan",
      target: repo,
      flags: { noCache: true, streams: [] },
    };
    const code = await runScanCommand(args, ioOf());
    expect(code).toBe(0);
    const reportDirs = (await readdir(root)).filter((entry) =>
      entry.startsWith("code-scanner-report-"),
    );
    expect(reportDirs).toHaveLength(1);
    const reportDir = reportDirs.at(0);
    if (reportDir === undefined) {
      throw new Error("default report directory was not created");
    }
    expect(await scannedPaths(join(root, reportDir))).toContain("src/a.ts");
  });
});

describe("runScanCommand: findings.db covers every reported file", () => {
  it("persists read-phase skipped/error rows matching findings.json", async () => {
    const { root, repo } = await makeReadPhaseRepo();
    const outDir = join(root, "out");
    const io = ioOf();
    const code = await runScanCommand(scanArgs(repo, outDir), io);
    expect(code).toBe(3);
    expect(io.stderr.join("")).toContain(
      "warning: 1 file could not be checked (file-read-failed: 1)",
    );
    await assertReadPhaseReport(outDir);
  });
});

describe("runScanCommand: read-phase exclusions under Pi", () => {
  it("writes the report when a binary and a symlink sit outside Pi", async () => {
    const { root, repo } = await makePiExclusionRepo();
    const code = await runPiExclusionScan(root, repo);
    const outDir = join(root, "out");
    expect(code).toBe(0);
    await assertPiCoverageSummary(outDir);
    await assertPiExclusionRows(outDir);
  });
});

const makeReadPhaseRepo = async (): Promise<{ root: string; repo: string }> => {
  const root = await mkdtemp(join(tmpdir(), "codescan-scan-"));
  roots.push(root);
  const repo = join(root, "repo");
  setHistoryPath(repo);
  await mkdir(join(repo, "src"), { recursive: true });
  await writeFile(join(repo, "src/a.ts"), "export const a = 1;\n", "utf8");
  await writeFile(join(repo, "gone.txt"), "deleted after git add\n", "utf8");
  await writeFile(join(repo, "locked.txt"), "unreadable\n", "utf8");
  await symlink("src/a.ts", join(repo, "link.ts"));
  await writeFile(join(repo, "code-scanner.config.json"), JSON.stringify({ streams: [] }), "utf8");
  git(repo, ["init", "-q"]);
  git(repo, ["add", "src/a.ts", "gone.txt", "locked.txt", "link.ts"]);
  // Tracked in the index but wrong in the worktree: gone.txt →
  // skipped(missing), locked.txt → error(file-read-failed),
  // link.ts → skipped(symlink). None of them forms a group.
  await rm(join(repo, "gone.txt"));
  await chmod(join(repo, "locked.txt"), 0o000);
  return { root, repo };
};

const requireScanRow = (store: HistoryStore): ScanRecord => {
  const scan = store.listScans({ limit: 1, offset: 0 })[0];
  if (scan === undefined) {
    throw new Error("no scan row in findings.db");
  }
  return scan;
};

const assertRowsMatchVerdicts = (
  rows: ReadonlyMap<string, HistoryFileRow>,
  files: readonly FileVerdict[],
): void => {
  files.forEach((file) => {
    const row = rows.get(file.path);
    expect(row?.verdict, file.path).toBe(file.verdict);
    expect(row?.skipReason, file.path).toBe(file.verdict === "skipped" ? file.reason : undefined);
    expect(row?.errorCode, file.path).toBe(file.verdict === "error" ? file.code : undefined);
  });
};

const assertReadPhaseReport = async (outDir: string): Promise<void> => {
  const doc = JSON.parse(await readFile(join(outDir, "findings.json"), "utf8")) as {
    files: readonly FileVerdict[];
  };
  const store = openHistory(join(outDir, "findings.db"));
  try {
    const scan = requireScanRow(store);
    const rows = new Map(store.files(scan.id).map((row) => [row.path, row]));
    // Every verdict the report lists must have a matching files row —
    // read-phase rejects included (they never reached a group).
    expect([...rows.keys()].sort()).toEqual(doc.files.map((file) => file.path).toSorted());
    assertRowsMatchVerdicts(rows, doc.files);
    expect(rows.get("link.ts")).toMatchObject({ verdict: "skipped", skipReason: "symlink" });
    expect(rows.get("gone.txt")).toMatchObject({ verdict: "skipped", skipReason: "missing" });
    expect(rows.get("locked.txt")).toMatchObject({
      verdict: "error",
      errorCode: "file-read-failed",
    });
    // No detector ran — no resume keys may exist.
    expect(store.completedKeys(scan.id).size).toBe(0);
  } finally {
    store.close();
  }
};

const makePiExclusionRepo = async (): Promise<{ root: string; repo: string }> => {
  const root = await mkdtemp(join(tmpdir(), "codescan-scan-"));
  roots.push(root);
  const repo = join(root, "repo");
  setHistoryPath(repo);
  await mkdir(join(repo, "src"), { recursive: true });
  await writeFile(join(repo, "src/a.ts"), "export const a = 1;\n", "utf8");
  // A NUL byte makes blob.bin a binary pseudo-group; link.ts is cut
  // before any detector. Both stay outside Pi's selection domain
  // (spec scan-orchestration-pi: pi coverage).
  await writeFile(join(repo, "blob.bin"), Buffer.from([0x50, 0x00, 0x01]));
  await symlink("src/a.ts", join(repo, "link.ts"));
  git(repo, ["init", "-q"]);
  git(repo, ["add", "src/a.ts", "blob.bin", "link.ts"]);
  return { root, repo };
};

const runPiExclusionScan = async (root: string, repo: string): Promise<number> => {
  setField(preflightGate, "bypass", true);
  const outDir = join(root, "out");
  const configPath = join(root, "trusted.json");
  await writeFile(configPath, JSON.stringify({ pi: PI_SECTION }));
  const args = scanArgs(repo, outDir);
  return runScanCommand({ ...args, configPath, flags: { ...args.flags, streams: ["pi"] } }, ioOf());
};

const assertPiCoverageSummary = async (outDir: string): Promise<void> => {
  expect(detectorControls.calls).toEqual(["src/a.ts"]);
  const summary = JSON.parse(await readFile(join(outDir, "summary.json"), "utf8")) as {
    piCoverage: unknown;
  };
  expect(summary.piCoverage).toEqual({
    mode: "full",
    eligible: 1,
    selected: 1,
    checked: 1,
    notSelected: 0,
    errors: 0,
    technicalSkipped: 0,
    calls: 1,
  });
};

const assertPiLinkRow = (
  outDir: string,
  excluded: { piStatus: string; piReason: string },
): void => {
  const store = openHistory(join(outDir, "findings.db"));
  try {
    const scan = requireScanRow(store);
    const rows = new Map(store.files(scan.id).map((row) => [row.path, row]));
    expect(rows.get("link.ts")).toMatchObject({
      skipReason: "symlink",
      ...excluded,
    });
  } finally {
    store.close();
  }
};

const assertPiExclusionRows = async (outDir: string): Promise<void> => {
  const excluded = { piStatus: "technical-skip", piReason: "file-excluded" };
  const doc = JSON.parse(await readFile(join(outDir, "findings.json"), "utf8")) as {
    files: readonly FileVerdict[];
  };
  const files = new Map(doc.files.map((file) => [file.path, file]));
  expect(files.get("blob.bin")).toMatchObject({
    verdict: "skipped",
    reason: "binary",
    ...excluded,
  });
  expect(files.get("link.ts")).toMatchObject({
    verdict: "skipped",
    reason: "symlink",
    ...excluded,
  });
  assertPiLinkRow(outDir, excluded);
};

const findingVariants: readonly RawFindingInput[] = [
  {
    kind: "person-name",
    excerpt: "{{PERSON:1}}",
    span: { startLine: 1, endLine: 1 },
    confidence: "low",
    detectorVersion: "oss@fixture",
  },
  {
    kind: "person-name",
    excerpt: "{{PERSON:1}}",
    span: { startLine: 1, endLine: 3 },
    confidence: "high",
    detectorVersion: "oss@fixture",
  },
];

const expectedFinding = {
  kind: "person-name",
  paths: ["src/a.ts"],
  detectors: ["oss"],
  severity: "high",
  confidence: "high",
  span: { startLine: 1, endLine: 3 },
};

const findingMetadata = ({
  id,
  paths,
  kind,
  detectors,
  severity,
  confidence,
  span,
  detectorVersion,
}: Finding) => ({ id, paths, kind, detectors, severity, confidence, span, detectorVersion });

const assertFindingParity = (doc: unknown, dbPath: string, scanId: string): void => {
  const store = openHistory(dbPath);
  try {
    const findings = store.consolidatedFindings(scanId);
    expect.soft(findings).toMatchObject([expectedFinding]);
    expect.soft(doc).toMatchObject({ findings: findings.map(findingMetadata) });
  } finally {
    store.close();
  }
};

const assertReportFindingParity = async (outDir: string): Promise<void> => {
  const doc: unknown = JSON.parse(await readFile(join(outDir, "findings.json"), "utf8"));
  expect.soft(doc).toMatchObject({ findings: [expectedFinding] });
  const dbPath = join(outDir, "findings.db");
  const store = openHistory(dbPath);
  try {
    const { id } = requireScanRow(store);
    assertFindingParity(doc, dbPath, id);
    assertFindingParity(doc, historyPath.value, id);
  } finally {
    store.close();
  }
};

const runFindingParityScan = async (
  repo: string,
  outDir: string,
  configPath: string,
): Promise<void> => {
  const args = scanArgs(repo, outDir);
  const code = await runScanCommand(
    {
      ...args,
      configPath,
      flags: { ...args.flags, streams: ["oss"], noCache: false },
    },
    ioOf(),
  );
  expect(code).toBe(1);
};

describe("runScanCommand: report and history finding parity", () => {
  it("keeps severity and range in both history stores on cold and cached runs", async () => {
    const { root, repo } = await makeRepo();
    setHistoryPath(repo);
    setField(preflightGate, "bypass", true);
    setField(detectorFindings, "value", findingVariants);
    await writeFile(join(repo, "src/a.ts"), "one\ntwo\nthree\n");
    git(repo, ["add", "src/a.ts"]);
    const configPath = join(root, "trusted.json");
    await writeFile(configPath, JSON.stringify({ cache: { dir: "cache" } }));
    const cold = join(root, "cold");
    const cached = join(root, "cached");
    await runFindingParityScan(repo, cold, configPath);
    const calls = [...detectorControls.calls].sort();
    expect(calls).toEqual(["report/old.html", "report2/keep.txt", "src/a.ts"]);
    const cacheEntries = await readdir(join(root, "cache"));
    expect(cacheEntries.filter((path) => path.endsWith(".json"))).toHaveLength(3);
    await runFindingParityScan(repo, cached, configPath);
    expect([...detectorControls.calls].sort()).toEqual(calls);
    await assertReportFindingParity(cold);
    await assertReportFindingParity(cached);
  });
});
