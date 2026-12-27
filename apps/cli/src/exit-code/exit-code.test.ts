import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { exitCodeFor } from "../baseline/scan-baseline.js";
import { main } from "../main.js";
import { forEachSequential } from "../test-utils/scan/async-fixture.js";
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
  skippedFile,
} from "./exit-code-test/scan-outcome.fixture.js";
import { runScan } from "./exit-code-test/scan-run.fixture.js";

vi.mock("../viewer-template.js", () => ({
  loadHtmlTemplate: () => Promise.resolve("<!doctype html><script>__REPORT_JSON__</script>"),
}));

afterEach(async () => {
  await forEachSequential(roots.splice(0), async (dir) => {
    await rm(dir, { recursive: true, force: true });
  });
});

const findingFlagRows = [
  { findings: false, errors: false, noFail: false, allow: false, code: 0 },
  { findings: false, errors: false, noFail: false, allow: true, code: 0 },
  { findings: false, errors: false, noFail: true, allow: false, code: 0 },
  { findings: false, errors: false, noFail: true, allow: true, code: 0 },
  { findings: true, errors: false, noFail: false, allow: false, code: 1 },
  { findings: true, errors: false, noFail: false, allow: true, code: 1 },
  { findings: true, errors: false, noFail: true, allow: false, code: 0 },
  { findings: true, errors: false, noFail: true, allow: true, code: 0 },
  { findings: false, errors: true, noFail: false, allow: false, code: 3 },
  { findings: false, errors: true, noFail: false, allow: true, code: 0 },
  { findings: false, errors: true, noFail: true, allow: false, code: 3 },
  { findings: false, errors: true, noFail: true, allow: true, code: 0 },
  { findings: true, errors: true, noFail: false, allow: false, code: 1 },
  { findings: true, errors: true, noFail: false, allow: true, code: 1 },
  { findings: true, errors: true, noFail: true, allow: false, code: 3 },
  { findings: true, errors: true, noFail: true, allow: true, code: 0 },
] as const;

const skipFlagRows = [
  { findings: false, noFail: false, allow: false, skipped: 2, code: 3 },
  { findings: false, noFail: true, allow: false, skipped: 1, code: 3 },
  { findings: false, noFail: false, allow: true, skipped: 1, code: 3 },
  { findings: true, noFail: false, allow: false, skipped: 1, code: 1 },
  { findings: true, noFail: true, allow: true, skipped: 1, code: 3 },
  { findings: true, noFail: true, allow: false, skipped: 1, code: 3 },
  { findings: false, noFail: false, allow: false, skipped: 0, code: 3 },
] as const;

describe("exitCodeFor: findings x check errors x flags", () => {
  it.each(findingFlagRows)(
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
});

describe("exitCodeFor: fail-on-skip flags", () => {
  it.each(skipFlagRows)(
    "fail-on-skip findings=$findings no-fail=$noFail allow=$allow skipped=$skipped → $code",
    async (row) => {
      const io = ioOf();
      const code = await exitCodeFor(
        config({
          failOnSkip: true,
          noFail: row.noFail,
          allowCheckErrors: row.allow,
        }),
        outcome(row.findings ? [finding] : [], [], coverageOf(row.skipped)),
        { baseline: undefined, suppressed: 0, io },
      );
      expect(code).toBe(row.code);
      expect(io.stderr).toEqual(
        row.skipped === 0
          ? ["warning: no files were checked\n"]
          : [`warning: files were skipped (oss: ${String(row.skipped)})\n`],
      );
    },
  );
});

describe("exitCodeFor: skip count warnings", () => {
  it("names the skip count of every stream", async () => {
    const io = ioOf();
    const code = await exitCodeFor(
      config({ failOnSkip: true }),
      outcome([], [], coverageWith({ oss: 1, pi: 2 })),
      { baseline: undefined, suppressed: 0, io },
    );
    expect(code).toBe(3);
    expect(io.stderr).toEqual(["warning: files were skipped (oss: 1, pi: 2)\n"]);
  });

  it("keeps an existing check-error 3 under fail-on-skip", async () => {
    const io = ioOf();
    const code = await exitCodeFor(
      config({ failOnSkip: true }),
      outcome([], [errorFile()], coverageOf(1)),
      { baseline: undefined, suppressed: 0, io },
    );
    expect(code).toBe(3);
    expect(io.stderr).toEqual([
      "warning: 1 file could not be checked (file-read-failed: 1)\n",
      "warning: files were skipped (oss: 1)\n",
    ]);
  });
});

describe("exitCodeFor: stopped runs and baselined findings", () => {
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

  it("takes the error code when every finding is baselined", async () => {
    const code = await exitCodeFor(config(), outcome([finding], [errorFile()]), {
      baseline: undefined,
      suppressed: 1,
      io: ioOf(),
    });
    expect(code).toBe(3);
  });
});

describe("exitCodeFor: failed baseline write", () => {
  it("lets a failed baseline write win over the check-error code", async () => {
    const root = await mkdtemp(join(tmpdir(), "exit-code-baseline-"));
    roots.push(root);
    const io = ioOf();
    const code = await exitCodeFor(config(), outcome([finding], [errorFile()]), {
      baseline: { digest, writePath: join(root, "missing", "baseline.json") },
      suppressed: 0,
      io,
    });
    expect(code).toBe(2);
    expect(io.stderr[0]).toContain("warning: 1 file could not be checked");
  });
});

describe("exitCodeFor: check-error warnings", () => {
  it("writes one warning line with error codes sorted alphabetically", async () => {
    const io = ioOf();
    await exitCodeFor(
      config({ allowCheckErrors: true }),
      outcome([], [errorFile("oss-fio-timeout"), errorFile("file-read-failed")]),
      { baseline: undefined, suppressed: 0, io },
    );
    expect(io.stderr).toEqual([
      "warning: 2 files could not be checked (file-read-failed: 1, oss-fio-timeout: 1)\n",
    ]);
  });

  it("uses the singular noun for one file", async () => {
    const io = ioOf();
    await exitCodeFor(config(), outcome([], [errorFile("oss-fio-timeout")]), {
      baseline: undefined,
      suppressed: 0,
      io,
    });
    expect(io.stderr).toEqual(["warning: 1 file could not be checked (oss-fio-timeout: 1)\n"]);
  });
});

describe("exitCodeFor: skipped file without check errors", () => {
  it("warns without errors not at all", async () => {
    const io = ioOf();
    await exitCodeFor(config(), outcome([], [skippedFile()]), {
      baseline: undefined,
      suppressed: 0,
      io,
    });
    expect(io.stderr).toEqual([]);
  });
});

const personOnly = {
  "config.ts": "// Иванов Иван Иванович\nexport const a = 1;\n",
} as const;

const timeoutConfig = { schemaVersion: 1, fioTaskTimeoutMs: 1 } as const;

const filesWithBinary = {
  "clean.ts": "export const a = 1;\n",
  "blob.bin": "\u0000binary\u0000",
} as const;

describe("main: scan clean runs and skipped files", () => {
  it(
    "exits 0 for a clean run",
    async () => {
      const run = await runScan({ "clean.ts": "export const a = 1;\n" }, { schemaVersion: 1 });
      expect(run.code).toBe(0);
      expect(run.stderr).not.toContain("could not be checked");
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it(
    "exits 0 for a binary file without --fail-on-skip",
    async () => {
      const run = await runScan(filesWithBinary, { schemaVersion: 1 });
      expect(run.code).toBe(0);
      expect(run.stderr).not.toContain("skipped");
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it(
    "exits 3 with --fail-on-skip for a binary file",
    async () => {
      const run = await runScan(filesWithBinary, { schemaVersion: 1 }, ["--fail-on-skip"]);
      expect(run.code).toBe(3);
      expect(run.stderr).toContain("warning: files were skipped (oss: 1)");
    },
    REAL_SCAN_TIMEOUT_MS,
  );
});

describe("main: scan check errors", () => {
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

  it(
    "keeps exit 3 under --no-fail",
    async () => {
      const run = await runScan(personOnly, timeoutConfig, ["--no-fail"]);
      expect(run.code).toBe(3);
    },
    REAL_SCAN_TIMEOUT_MS,
  );
});

describe("main: scan flag overrides and config errors", () => {
  it(
    "exits 0 under --allow-check-errors",
    async () => {
      const run = await runScan(personOnly, timeoutConfig, ["--allow-check-errors"]);
      expect(run.code).toBe(0);
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  it(
    "exits 2 when the named --config file is missing",
    async () => {
      const { root, repo } = await makeRepo({});
      const missing = join(root, "missing.json");
      const io = ioOf();
      const code = await main(["scan", repo, "--config", missing, "--out", join(root, "report")], {
        ...io,
        env: {
          PATH: process.env.PATH,
          CODESCAN_HISTORY_PATH: join(root, "history.db"),
        },
      });
      expect(code).toBe(2);
      expect(io.stderr.join("")).toContain(`config error: config file not found: ${missing}`);
    },
    REAL_SCAN_TIMEOUT_MS,
  );
});

it("fails a short stream even when a sibling checked the file", async () => {
  const result = outcome([], [{ path: "a.ts", verdict: "clean", findingIds: [] }], {
    ...coverageOf(),
    oss: { checked: 1, skipped: 0, errors: 0 },
    agw: { checked: 0, skipped: 0, errors: 0 },
  });
  expect(
    await exitCodeFor(config({ streams: ["oss", "agw"] }), result, {
      baseline: undefined,
      suppressed: 0,
      io: ioOf(),
    }),
  ).toBe(3);
});

it.each([true, false])("handles an empty scan with failOnSkip=%s", async (failOnSkip) => {
  expect(
    await exitCodeFor(config({ failOnSkip }), outcome([], []), {
      baseline: undefined,
      suppressed: 0,
      io: ioOf(),
    }),
  ).toBe(failOnSkip ? 3 : 0);
});
