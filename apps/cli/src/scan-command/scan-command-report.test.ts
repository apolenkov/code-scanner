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

import type { FileVerdict } from "@codescan/core";
import { openHistory } from "@codescan/history";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ScanArgs } from "../args/args.js";
import { setField } from "../test-utils/async-fixture/mutable-fixture.js";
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
} from "../test-utils/async-fixture/scan-command.fixture.js";
import {
  detectorControls,
  historyControls,
  preflightGate,
  reportPathRace,
} from "../test-utils/async-fixture/scan-command-mocks.fixture.js";
import { runScanCommand } from "./scan-command.js";

vi.mock("@codescan/history", async (importOriginal) =>
  (await import("../test-utils/async-fixture/scan-command-mocks.fixture.js")).historyMock(
    importOriginal,
  ),
);
vi.mock("@codescan/detectors", async (importOriginal) =>
  (await import("../test-utils/async-fixture/scan-command-mocks.fixture.js")).detectorsMock(
    importOriginal,
  ),
);
vi.mock("../preflight/preflight.js", async (importOriginal) =>
  (await import("../test-utils/async-fixture/scan-command-mocks.fixture.js")).preflightMock(
    importOriginal,
  ),
);
vi.mock("../preflight/report-paths.js", async (importOriginal) =>
  (await import("../test-utils/async-fixture/scan-command-mocks.fixture.js")).reportPathsMock(
    importOriginal,
  ),
);
vi.mock("../viewer-template.js", async () =>
  (await import("../test-utils/async-fixture/scan-command-mocks.fixture.js")).viewerTemplateMock(),
);

/** Repo-relative paths the run actually discovered (findings.json). */
const scannedPaths = async (outDir: string): Promise<readonly string[]> => {
  const doc = JSON.parse(await readFile(join(outDir, "findings.json"), "utf8")) as {
    files: readonly { path: string }[];
  };
  return doc.files.map((file) => file.path);
};

afterEach(cleanupFixtures);

describe("runScanCommand: report-dir boundary", () => {
  caseStep0001();
  caseStep0002();
  caseStep0003();
  caseStep0004();
  caseStep0005();
  caseStep0006();
  caseStep0007();
  caseStep0008();
  caseStep0009();
  caseStep0010();
});

describe("runScanCommand: findings.db covers every reported file", () => {
  it("persists read-phase skipped/error rows matching findings.json", async () => {
    const root = await mkdtemp(join(tmpdir(), "codescan-scan-"));
    roots.push(root);
    const repo = join(root, "repo");
    setHistoryPath(repo);
    await mkdir(join(repo, "src"), { recursive: true });
    await writeFile(join(repo, "src/a.ts"), "export const a = 1;\n", "utf8");
    await writeFile(join(repo, "gone.txt"), "deleted after git add\n", "utf8");
    await writeFile(join(repo, "locked.txt"), "unreadable\n", "utf8");
    await symlink("src/a.ts", join(repo, "link.ts"));
    await writeFile(
      join(repo, "code-scanner.config.json"),
      JSON.stringify({ streams: [] }),
      "utf8",
    );
    await splitStep0005(repo, root);
  });
});

describe("runScanCommand: read-phase exclusions under Pi", () => {
  it("writes the report when a binary and a symlink sit outside Pi", async () => {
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
    setField(preflightGate, "bypass", true);

    const outDir = join(root, "out");
    const configPath = join(root, "trusted.json");
    await writeFile(configPath, JSON.stringify({ pi: PI_SECTION }));
    const args = scanArgs(repo, outDir);
    const code = await runScanCommand(
      { ...args, configPath, flags: { ...args.flags, streams: ["pi"] } },
      ioOf(),
    );

    await splitStep0006(code, outDir);
  });
});

function caseStep0001(): void {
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
}

function caseStep0002(): void {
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
}

function caseStep0003(): void {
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
}

function caseStep0004(): void {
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
}

function caseStep0005(): void {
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
}

function caseStep0006(): void {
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
}

function caseStep0007(): void {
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
}

function caseStep0008(): void {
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
}

function caseStep0009(): void {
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
}

function caseStep0010(): void {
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
}

function splitStep0001(
  rows: Map<string, import("@codescan/history").HistoryFileRow>,
  store: import("@codescan/history").HistoryStore,
  scan: import("@codescan/history").ScanRecord,
): void {
  expect(rows.get("link.ts")).toMatchObject({
    verdict: "skipped",
    skipReason: "symlink",
  });
  expect(rows.get("gone.txt")).toMatchObject({
    verdict: "skipped",
    skipReason: "missing",
  });
  expect(rows.get("locked.txt")).toMatchObject({
    verdict: "error",
    errorCode: "file-read-failed",
  });
  expect(store.completedKeys(scan.id).size).toBe(0);
}

function splitStep0002(outDir: string, excluded: { piStatus: string; piReason: string }): void {
  const store = openHistory(join(outDir, "findings.db"));
  try {
    const scan = store.listScans({ limit: 1, offset: 0 })[0];
    if (scan === undefined) {
      throw new Error("no scan row in findings.db");
    }
    const rows = new Map(store.files(scan.id).map((row) => [row.path, row]));
    expect(rows.get("link.ts")).toMatchObject({
      skipReason: "symlink",
      ...excluded,
    });
  } finally {
    store.close();
  }
}

function splitStep0003(
  store: import("@codescan/history").HistoryStore,
  doc: { files: readonly FileVerdict[] },
): void {
  try {
    const scan = store.listScans({ limit: 1, offset: 0 })[0];
    if (scan === undefined) {
      throw new Error("no scan row in findings.db");
    }
    const rows = new Map(store.files(scan.id).map((row) => [row.path, row]));
    // Every verdict the report lists must have a matching files row —
    // read-phase rejects included (they never reached a group).
    expect([...rows.keys()].sort()).toEqual(doc.files.map((file) => file.path).toSorted());
    doc.files.forEach((file) => {
      {
        const row = rows.get(file.path);
        expect(row?.verdict, file.path).toBe(file.verdict);
        expect(row?.skipReason, file.path).toBe(
          file.verdict === "skipped" ? file.reason : undefined,
        );
        expect(row?.errorCode, file.path).toBe(file.verdict === "error" ? file.code : undefined);
      }
    });
    splitStep0001(rows, store, scan);
  } finally {
    store.close();
  }
}

async function splitStep0004(outDir: string): Promise<void> {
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
  splitStep0002(outDir, excluded);
}

async function splitStep0005(repo: string, root: string): Promise<void> {
  git(repo, ["init", "-q"]);
  git(repo, ["add", "src/a.ts", "gone.txt", "locked.txt", "link.ts"]);
  await rm(join(repo, "gone.txt"));
  await chmod(join(repo, "locked.txt"), 0o000);
  const outDir = join(root, "out");
  const io = ioOf();
  const code = await runScanCommand(scanArgs(repo, outDir), io);
  expect(code).toBe(3);
  expect(io.stderr.join("")).toContain(
    "warning: 1 file could not be checked (file-read-failed: 1)",
  );
  const doc = JSON.parse(await readFile(join(outDir, "findings.json"), "utf8")) as {
    files: readonly FileVerdict[];
  };
  const store = openHistory(join(outDir, "findings.db"));
  splitStep0003(store, doc);
}

async function splitStep0006(code: number, outDir: string): Promise<void> {
  expect(code).toBe(0);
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
  await splitStep0004(outDir);
}
