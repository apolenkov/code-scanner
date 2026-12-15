import { rm } from "node:fs/promises";

import { afterEach, describe, expect, it, vi } from "vitest";

import { forEachSequential } from "../test-utils/async-fixture/async-fixture.js";
import { REAL_SCAN_TIMEOUT_MS, roots } from "./exit-code-test/helper-1.fixture.js";
import {
  runScan,
  splitStep0006,
  splitStep0015,
  splitStep0024,
} from "./exit-code-test/helper-2.fixture.js";

vi.mock("../viewer-template.js", () => ({
  loadHtmlTemplate: () => Promise.resolve("<!doctype html><script>__REPORT_JSON__</script>"),
}));

afterEach(async () => {
  await forEachSequential(roots.splice(0), async (dir) => {
    await rm(dir, { recursive: true, force: true });
  });
});

describe("exitCodeFor: findings x check errors x flags", () => {
  const rows = [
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

  splitStep0024(rows);
});

describe("main: scan check-error exit codes", () => {
  const personOnly = {
    "config.ts": "// Иванов Иван Иванович\nexport const a = 1;\n",
  } as const;

  const timeoutConfig = { schemaVersion: 1, fioTaskTimeoutMs: 1 } as const;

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
    "exits 3 with --fail-on-skip for a binary file and 0 without it",
    async () => {
      await splitStep0006();
    },
    REAL_SCAN_TIMEOUT_MS,
  );

  splitStep0015(personOnly, timeoutConfig);
});
