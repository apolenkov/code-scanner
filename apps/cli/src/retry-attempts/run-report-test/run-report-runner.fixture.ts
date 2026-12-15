import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { ResolvedScanConfig } from "@codescan/core";
import { createNullCacheStore } from "@codescan/core";

import type { RunHistory } from "../../central/history.js";
import type { Io } from "../../exit-code/io.js";
import { createProgressPrinter } from "../../preflight/progress.js";
import { setField } from "../../test-utils/async-fixture/mutable-fixture.js";
import { createMutableArray, type MutableArray } from "../../ui/lifecycle/mutable-collections.js";
import { executeScan } from "../run-report.js";
import {
  type FinishRecord,
  roots,
  type RunResult,
  scanControl,
} from "./run-report-setup.fixture.js";

const historyFor = (finishes: MutableArray<FinishRecord>): RunHistory => ({
  onProgress: () => undefined,
  onGroupCompleted: () => undefined,
  onReadPhaseVerdicts: () => undefined,
  recordManifest: () => undefined,
  recordManifestHashes: () => undefined,
  finish: (status, summary) => finishes.push({ status, summary }),
  close: () => undefined,
});

const ioFor = (lines: MutableArray<string>): Io => ({
  out: (line) => lines.push(line),
  err: () => undefined,
  env: {},
  isTty: false,
});

export const run = async (config: ResolvedScanConfig, outcome: unknown): Promise<RunResult> => {
  const root = await mkdtemp(join(tmpdir(), "code-scanner-run-report-"));
  roots.push(root);
  const outDir = join(root, "report");
  await mkdir(outDir);
  setField(scanControl, "outcome", outcome);
  const finishes = createMutableArray<FinishRecord>();
  const lines = createMutableArray<string>();
  const io = ioFor(lines);
  await executeScan({
    targetDir: join(root, "target"),
    config,
    built: { detectors: [], close: () => Promise.resolve() },
    cache: createNullCacheStore(),
    configHash: "config-hash",
    detectorVersions: ["pi@1", "laya@1"],
    outDir,
    history: historyFor(finishes),
    printer: createProgressPrinter(io.out, false),
    controller: new AbortController(),
    io,
  });
  return { root, finishes, lines };
};
