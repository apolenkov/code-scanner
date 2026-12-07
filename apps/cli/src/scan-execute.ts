// Scan execution (spec cli-contract "scan command"): a resolved input →
// output workspace → detector build → run-history sinks → executeScan →
// exit code. scan-command.ts stays the thin orchestrator (preflight,
// abort wiring, exit mapping); this module owns the resource lifecycle.

import { mkdir, realpath } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import type { CacheStore, ScanOutcome } from "@codescan/core";
import {
  createFileCacheStore,
  createNullCacheStore,
  gitHeadSha,
  listTrackedFiles,
} from "@codescan/core";

import type { CentralRun, RunHistory } from "./central/history.js";
import { combineRunHistory, openRunHistory } from "./central/history.js";
import type { Io } from "./io.js";
import { pinnedCacheOf } from "./pi/endpoint-resolve.js";
import { fullScanDir, writeFullScanMark } from "./pi/full-scan-mark.js";
import { createProgressPrinter } from "./progress.js";
import {
  canonicalizeReportPath,
  dirsOverlap,
  isInsideDir,
} from "./report-paths.js";
import {
  buildRequestFingerprint,
  centralScanInput,
} from "./request-fingerprint.js";
import { executeScan } from "./run-report.js";
import type { BaselineOptions } from "./scan-baseline.js";
import { exitCodeFor } from "./scan-baseline.js";
import type { ResolvedInput } from "./scan-input.js";
import type { BuiltDetectors } from "./wire-detectors.js";
import { buildDetectors, detectorInput } from "./wire-detectors.js";

interface ScanResources {
  built: BuiltDetectors | undefined;
  history: RunHistory | undefined;
  printer: ReturnType<typeof createProgressPrinter> | undefined;
  scanOpened: boolean;
}

const newScanResources = (): ScanResources => ({
  built: undefined,
  history: undefined,
  printer: undefined,
  scanOpened: false,
});

const failScanHistory = (
  resources: ScanResources,
  central: CentralRun,
): void => {
  if (!resources.scanOpened) {
    return;
  }
  try {
    (resources.history ?? central).finish("failed", undefined);
  } catch {
    // Keep the original failure; a failed sink is not retried after lease loss.
  }
};

/** Every step runs even when an earlier one fails, and no step may replace
 * the failure that triggered the cleanup; a failed step is still reported,
 * so a history that did not close cleanly is visible to the operator. */
const closeScanResources = async (
  resources: ScanResources,
  io: Io,
): Promise<void> => {
  const steps: readonly (() => void | Promise<void>)[] = [
    () => resources.printer?.close(),
    () => resources.history?.close(),
    () => resources.built?.close(),
  ];
  for (const step of steps) {
    try {
      await step();
    } catch (error) {
      io.err(`warning: closing scan resources failed: ${String(error)}\n`);
    }
  }
};

const defaultOutDir = (targetDir: string): string =>
  resolve(dirname(targetDir), `code-scanner-report-${Date.now()}`);

interface ScanPlan {
  readonly targetDir: string;
  readonly outDir: string;
  readonly built: BuiltDetectors;
}

/** Canonical dirs, report-dir boundary and detector wiring. */
const planScan = async (resolved: ResolvedInput, io: Io): Promise<ScanPlan> => {
  const { config } = resolved;
  // Validate the report destination before creating it. Canonical paths
  // keep symlink aliases from bypassing the target boundary.
  const targetDir = await realpath(resolved.targetDir);
  const outPath = resolve(config.out ?? defaultOutDir(targetDir));
  const canonicalOutPath = await canonicalizeReportPath(outPath);
  if (dirsOverlap(targetDir, canonicalOutPath)) {
    throw new Error("report directory must be outside the scan target");
  }
  await mkdir(outPath, { recursive: true });
  const outDir = await realpath(outPath);
  // Recheck the path used after mkdir in case an ancestor changed after the
  // pre-creation boundary check.
  if (dirsOverlap(targetDir, outDir)) {
    throw new Error("report directory must be outside the scan target");
  }
  const tracked = (await listTrackedFiles(targetDir)).filter(
    (entry) => !isInsideDir(outDir, entry.absPath),
  );
  const built = buildDetectors(
    detectorInput(
      { ...resolved, targetDir },
      config.streams,
      new Set(tracked.map((entry) => entry.path)),
      io.env,
    ),
  );
  return { targetDir, outDir, built };
};

type Fingerprint = ReturnType<typeof buildRequestFingerprint>;
type ScanConfig = ResolvedInput["config"];

/** Report-local findings.db snapshot combined with the central row. */
const openReportHistory = (
  resolved: ResolvedInput,
  plan: ScanPlan,
  central: CentralRun,
  fingerprint: Fingerprint,
  headSha: string | undefined,
  startedAt: number,
): RunHistory => {
  const local = openRunHistory(plan.outDir, {
    scanId: central.scanId,
    owner: central.owner,
    targetDir: plan.targetDir,
    headSha,
    config: resolved.config,
    configHash: fingerprint.configHash,
    request: fingerprint.request,
    startedAt,
  });
  return combineRunHistory(central, local);
};

const cacheFor = (config: ScanConfig, io: Io): CacheStore =>
  config.cacheEnabled
    ? createFileCacheStore(config.cacheDir, (line) =>
        io.err(`warning: ${line}\n`),
      )
    : createNullCacheStore();

interface RunSession {
  readonly plan: ScanPlan;
  readonly fingerprint: Fingerprint;
  readonly history: RunHistory;
  readonly printer: ReturnType<typeof createProgressPrinter>;
}

/** Workspace + fingerprint + both history sinks + progress printer. Each
 * opened resource lands in `resources` as soon as it exists so the
 * finally-block cleanup sees the same set the old inline body did. */
const openRunSession = async (
  resolved: ResolvedInput,
  io: Io,
  central: CentralRun,
  resources: ScanResources,
): Promise<RunSession> => {
  const plan = await planScan(resolved, io);
  resources.built = plan.built;
  const fingerprint = buildRequestFingerprint(resolved, plan.built, {
    env: io.env,
  });
  const headSha = await gitHeadSha(plan.targetDir);
  const startedAt = Date.now();
  central.openScan(
    centralScanInput({
      targetDir: plan.targetDir,
      headSha,
      config: resolved.config,
      fingerprint,
      startedAt,
    }),
  );
  resources.scanOpened = true;
  const history = openReportHistory(
    resolved,
    plan,
    central,
    fingerprint,
    headSha,
    startedAt,
  );
  resources.history = history;
  // The TTY renderer emits its own overwrite codes (\r + ESC[K) — it
  // needs the unfiltered channel; every byte it interpolates is a
  // counter or an internal/config-validated id, never external text.
  const printer = createProgressPrinter(io.rawOut ?? io.out, io.isTty);
  resources.printer = printer;
  return { plan, fingerprint, history, printer };
};

/** A completed full scan with endpoint pins is the insurance ADR 0023 asks
 * for: remember when it happened, never fail the run over the bookkeeping. */
const recordFullScan = async (
  resolved: ResolvedInput,
  io: Io,
  status: ScanOutcome["status"],
): Promise<void> => {
  if (
    status !== "completed" ||
    resolved.piPinSource !== "endpoint" ||
    resolved.config.cacheEnabled
  ) {
    return;
  }
  await writeFullScanMark(fullScanDir(io.env), Date.now()).catch(
    (error: unknown) =>
      io.err(`warning: cannot record the full scan date: ${String(error)}\n`),
  );
};

/** Runs a fully-resolved scan; owns its resources for the call duration. */
export const runPreparedScan = async (
  resolved: ResolvedInput,
  io: Io,
  controller: AbortController,
  central: CentralRun,
  baseline?: BaselineOptions,
): Promise<number> => {
  const resources = newScanResources();
  try {
    const session = await openRunSession(resolved, io, central, resources);
    const { config } = resolved;
    // Pins taken from the endpoint: cache writes wait for the end-of-run probe.
    const pinned = pinnedCacheOf(resolved.piPinGuard, cacheFor(config, io));
    const { outcome, suppressed = 0 } = await executeScan({
      targetDir: session.plan.targetDir,
      config,
      built: session.plan.built,
      cache: pinned?.cache ?? cacheFor(config, io),
      configHash: session.fingerprint.configHash,
      outDir: session.plan.outDir,
      history: session.history,
      detectorVersions: session.fingerprint.detectors,
      printer: session.printer,
      controller,
      io,
      piGateStatus: resolved.piGateStatus,
      baseline,
    });
    await pinned?.settle(io);
    await recordFullScan(resolved, io, outcome.status);
    return await exitCodeFor(config, outcome, baseline, suppressed, io);
  } catch (error) {
    failScanHistory(resources, central);
    throw error;
  } finally {
    await closeScanResources(resources, io);
  }
};
