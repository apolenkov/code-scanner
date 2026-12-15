import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "vitest";

import { main } from "../../main.js";
import { exitCodeFor } from "../../retry-attempts/scan-baseline.js";
import type {
  CliRun,
  SplitType0001,
  SplitType0002,
  SplitType0003,
  SplitType0004,
  TestIo,
} from "./helper-1.fixture.js";
import {
  config,
  coverageOf,
  coverageWith,
  digest,
  errorFile,
  finding,
  ioOf,
  makeRepo,
  outcome,
  REAL_SCAN_TIMEOUT_MS,
  roots,
  splitArray0001,
  splitStep0001,
  splitStep0003,
  splitStep0005,
} from "./helper-1.fixture.js";

export const runScan = async (
  files: Readonly<Record<string, string>>,
  configValue: Readonly<Record<string, unknown>>,
  extraArgs: readonly string[] = [],
): Promise<CliRun> => {
  const { root, repo } = await makeRepo(files);
  const configPath = join(root, "config.json");
  await writeFile(configPath, JSON.stringify(configValue), "utf8");
  const io = ioOf();
  const code = await main([...splitArray0001({ repo, configPath, root, extraArgs })], {
    ...io,
    env: {
      PATH: process.env.PATH,
      CODESCAN_HISTORY_PATH: join(root, "history.db"),
    },
  });
  return splitStep0033(code, io);
};

async function splitStep0004(row: SplitType0001): Promise<void> {
  await splitStep0034(row);
}

export async function splitStep0006(): Promise<void> {
  const files = {
    "clean.ts": "export const a = 1;\n",
    "blob.bin": "\u0000binary\u0000",
  } as const;
  const without = await runScan(files, { schemaVersion: 1 });
  expect(without.code).toBe(0);
  expect(without.stderr).not.toContain("skipped");
  const withFlag = await runScan(files, { schemaVersion: 1 }, ["--fail-on-skip"]);
  expect(withFlag.code).toBe(3);
  expect(withFlag.stderr).toContain("warning: files were skipped (oss: 1)");
}

function splitStep0007(): void {
  it("writes one warning line with error codes sorted alphabetically", async () => {
    const io = ioOf();
    await exitCodeFor(
      config({ allowCheckErrors: true }),
      outcome([], [errorFile("oss-fio-timeout"), errorFile("file-read-failed")]),
      { baseline: undefined, suppressed: 0, io: io },
    );
    expect(io.stderr).toEqual([
      "warning: 2 files could not be checked (file-read-failed: 1, oss-fio-timeout: 1)\n",
    ]);
  });
  splitStep0001();
}

function splitStep0008(code: number, io: TestIo): CliRun {
  return splitStep0005(code, io);
}

function splitStep0009(
  personOnly: { readonly "config.ts": "// Иванов Иван Иванович\nexport const a = 1;\n" },
  timeoutConfig: { readonly schemaVersion: 1; readonly fioTaskTimeoutMs: 1 },
): void {
  it(
    "exits 0 under --allow-check-errors",
    async () => {
      const run = await runScan(personOnly, timeoutConfig, ["--allow-check-errors"]);
      expect(run.code).toBe(0);
    },
    REAL_SCAN_TIMEOUT_MS,
  );
  splitStep0003();
}

function splitStep0010(): void {
  it("lets a failed baseline write win over the check-error code", async () => {
    const root = await mkdtemp(join(tmpdir(), "exit-code-baseline-"));
    roots.push(root);
    const io = ioOf();
    const code = await exitCodeFor(config(), outcome([finding], [errorFile()]), {
      baseline: { digest, writePath: join(root, "missing", "baseline.json") },
      suppressed: 0,
      io: io,
    });
    expect(code).toBe(2);
    expect(io.stderr[0]).toContain("warning: 1 file could not be checked");
  });
  splitStep0007();
}

function splitStep0011(code: number, io: TestIo): CliRun {
  return splitStep0008(code, io);
}

function splitStep0012(
  personOnly: { readonly "config.ts": "// Иванов Иван Иванович\nexport const a = 1;\n" },
  timeoutConfig: { readonly schemaVersion: 1; readonly fioTaskTimeoutMs: 1 },
): void {
  it(
    "keeps exit 3 under --no-fail",
    async () => {
      const run = await runScan(personOnly, timeoutConfig, ["--no-fail"]);
      expect(run.code).toBe(3);
    },
    REAL_SCAN_TIMEOUT_MS,
  );
  splitStep0009(personOnly, timeoutConfig);
}

async function splitStep0013(): Promise<void> {
  const io = ioOf();
  const code = await exitCodeFor(
    config({ failOnSkip: true }),
    outcome([], [errorFile()], coverageOf(1)),
    { baseline: undefined, suppressed: 0, io: io },
  );
  expect(code).toBe(3);
  expect(io.stderr).toEqual([
    "warning: 1 file could not be checked (file-read-failed: 1)\n",
    "warning: files were skipped (oss: 1)\n",
  ]);
}

function splitStep0014(code: number, io: TestIo): CliRun {
  return splitStep0011(code, io);
}

export function splitStep0015(
  personOnly: { readonly "config.ts": "// Иванов Иван Иванович\nexport const a = 1;\n" },
  timeoutConfig: { readonly schemaVersion: 1; readonly fioTaskTimeoutMs: 1 },
): void {
  it(
    "exits 3 for a check error without findings and names no path",
    async () => {
      const run = await runScan(personOnly, timeoutConfig);
      expect(run.code).toBe(3);
      const warning = run.stderr.split("\n").find((line) => line.includes("could not be checked"));
      expect(warning).toBe("warning: 1 file could not be checked (oss-fio-timeout: 1)");
      expect(warning).not.toContain("config.ts");
    },
    REAL_SCAN_TIMEOUT_MS,
  );
  splitStep0012(personOnly, timeoutConfig);
}

function splitStep0016(): void {
  it("takes the error code when every finding is baselined", async () => {
    const code = await exitCodeFor(config(), outcome([finding], [errorFile()]), {
      baseline: undefined,
      suppressed: 1,
      io: ioOf(),
    });
    expect(code).toBe(3);
  });
  splitStep0010();
}

function splitStep0017(code: number, io: TestIo): CliRun {
  return splitStep0014(code, io);
}

function splitStep0018(): void {
  it("keeps an existing check-error 3 under fail-on-skip", async () => {
    await splitStep0013();
  });
  it.each(["stopped-manual", "stopped-deadline"] as const)(
    "never exits 0 for a %s run, whatever the flags",
    async (status) => {
      const code = await exitCodeFor(
        config({ noFail: true, allowCheckErrors: true }),
        { ...outcome([], []), status },
        { baseline: undefined, suppressed: 0, io: ioOf() },
      );
      expect(code).toBe(3);
    },
  );
  splitStep0016();
}

function splitStep0019(code: number, io: TestIo): CliRun {
  return splitStep0017(code, io);
}

function splitStep0020(): void {
  it("names the skip count of every stream", async () => {
    const io = ioOf();
    const code = await exitCodeFor(
      config({ failOnSkip: true }),
      outcome([], [], coverageWith({ oss: 1, pi: 2 })),
      { baseline: undefined, suppressed: 0, io: io },
    );
    expect(code).toBe(3);
    expect(io.stderr).toEqual(["warning: files were skipped (oss: 1, pi: 2)\n"]);
  });
  splitStep0018();
}

function splitStep0021(code: number, io: TestIo): CliRun {
  return splitStep0019(code, io);
}

function splitStep0022(): void {
  const skipRows = [
    { findings: false, noFail: false, allow: false, skipped: 2, code: 3 },
    { findings: false, noFail: true, allow: false, skipped: 1, code: 3 },
    { findings: false, noFail: false, allow: true, skipped: 1, code: 3 },
    { findings: true, noFail: false, allow: false, skipped: 1, code: 1 },
    { findings: true, noFail: true, allow: true, skipped: 1, code: 3 },
    { findings: true, noFail: true, allow: false, skipped: 1, code: 3 },
    { findings: false, noFail: false, allow: false, skipped: 0, code: 0 },
  ] as const;
  it.each(skipRows)(
    "fail-on-skip findings=$findings no-fail=$noFail allow=$allow skipped=$skipped → $code",
    async (row) => {
      await splitStep0004(row);
    },
  );
  splitStep0020();
}

function splitStep0023(code: number, io: TestIo): CliRun {
  return splitStep0021(code, io);
}

export function splitStep0024(rows: SplitType0002): void {
  splitStep0035(rows);
}

function splitStep0025(code: number, io: TestIo): CliRun {
  return splitStep0023(code, io);
}

function splitStep0026(code: number, io: TestIo): CliRun {
  return splitStep0025(code, io);
}

function splitStep0027(code: number, io: TestIo): CliRun {
  return splitStep0026(code, io);
}

function splitStep0028(code: number, io: TestIo): CliRun {
  return splitStep0027(code, io);
}

function splitStep0029(code: number, io: TestIo): CliRun {
  return splitStep0028(code, io);
}

function splitStep0030(code: number, io: TestIo): CliRun {
  return splitStep0029(code, io);
}

function splitStep0031(code: number, io: TestIo): CliRun {
  return splitStep0030(code, io);
}

function splitStep0032(code: number, io: TestIo): CliRun {
  return splitStep0031(code, io);
}

function splitStep0033(code: number, io: TestIo): CliRun {
  return splitStep0032(code, io);
}

async function splitStep0034(row: SplitType0003): Promise<void> {
  const io = ioOf();
  const code = await exitCodeFor(
    config({
      failOnSkip: true,
      noFail: row.noFail,
      allowCheckErrors: row.allow,
    }),
    outcome(row.findings ? [finding] : [], [], coverageOf(row.skipped)),
    { baseline: undefined, suppressed: 0, io: io },
  );
  expect(code).toBe(row.code);
  expect(io.stderr).toEqual(
    row.skipped === 0 ? [] : [`warning: files were skipped (oss: ${String(row.skipped)})\n`],
  );
}

function splitStep0035(rows: SplitType0004): void {
  it.each(rows)(
    "findings=$findings errors=$errors no-fail=$noFail allow=$allow → $code",
    async (row) => {
      const code = await exitCodeFor(
        config({ noFail: row.noFail, allowCheckErrors: row.allow }),
        outcome(row.findings ? [finding] : [], row.errors ? [errorFile()] : []),
        { baseline: undefined, suppressed: 0, io: ioOf() },
      );
      expect(code).toBe(row.code);
    },
  );
  splitStep0022();
}
