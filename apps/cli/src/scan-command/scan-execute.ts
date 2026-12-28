// Scan execution (spec cli-contract "scan command"): a resolved input →
// output workspace → detector build → run-history sinks → executeScan →
// exit code. scan-command.ts stays the thin orchestrator (preflight,
// abort wiring, exit mapping); this module owns the resource lifecycle.

import { mkdir, realpath } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import type { CacheStore } from "@codescan/core";
import {
  createFileCacheStore,
  createNullCacheStore,
  gitHeadSha,
  listTrackedFiles,
} from "@codescan/core";
import { assertReportDestination } from "@codescan/report";

import type { BaselineOptions } from "../baseline/scan-baseline.js";
import { exitCodeFor } from "../baseline/scan-baseline.js";
import type { CentralRun, RunHistory } from "../central/history.js";
import { combineRunHistory, openRunHistory } from "../central/history.js";
import type { BuiltDetectors } from "../detectors/wire-detectors.js";
import { buildDetectors, detectorInput } from "../detectors/wire-detectors.js";
import { buildRequestFingerprint, centralScanInput } from "../fingerprint/request-fingerprint.js";
import { pinnedCacheOf } from "../pi/endpoint-resolve.js";
import { fullScanDir, writeFullScanMark } from "../pi/full-scan-mark.js";
import type { Io } from "../process/io.js";
import { canonicalizeReportPath, dirsOverlap, isInsideDir } from "../run-report/report-paths.js";
import { executeScan } from "../run-report/run-report.js";
import { createStateCell, type StateCell } from "../state/state-cell.js";
import { createProgressPrinter } from "../terminal/progress.js";
import type { ResolvedInput } from "./scan-input.js";

interface ScanResources {
  readonly built: BuiltDetectors | undefined;
  readonly history: RunHistory | undefined;
  readonly printer: ReturnType<typeof createProgressPrinter> | undefined;
  readonly scanOpened: boolean;
}

const newScanResources = (): ScanResources => ({
  built: undefined,
  history: undefined,
  printer: undefined,
  scanOpened: false,
});

const failScanHistory = (resources: StateCell<ScanResources>, central: CentralRun): void => {
  const current = resources.get();
  if (!current.scanOpened) {
    return;
  }
  try {
    (current.history ?? central).finish("failed", undefined);
  } catch {
    // Keep the original failure; a failed sink is not retried after lease loss.
  }
};

const closeEach = async (steps: readonly (() => void | Promise<void>)[], io: Io): Promise<void> => {
  const [step, ...rest] = steps;
  if (step === undefined) return;
  try {
    await step();
  } catch (error) {
    io.err(`warning: closing scan resources failed: ${String(error)}\n`);
  }
  await closeEach(rest, io);
};

/** Every step runs even when an earlier one fails, and no step may replace
 * the failure that triggered the cleanup; a failed step is still reported,
 * so a history that did not close cleanly is visible to the operator. */
const closeScanResources = async (resources: StateCell<ScanResources>, io: Io): Promise<void> => {
  const current = resources.get();
  await closeEach(
    [() => current.printer?.close(), () => current.history?.close(), () => current.built?.close()],
    io,
  );
};

const defaultOutDir = (targetDir: string): string =>
  resolve(dirname(targetDir), `code-scanner-report-${String(Date.now())}`);

interface ScanPlan {
  readonly targetDir: string;
  readonly outDir: string;
  readonly built: BuiltDetectors;
}

const requireOutsideTarget = (targetDir: string, outDir: string): void => {
  if (dirsOverlap(targetDir, outDir)) {
    throw new Error("report directory must be outside the scan target");
  }
};

/** Creates the report directory outside the scan target and returns its canonical path. */
const createOutDir = async (targetDir: string, out: string | undefined): Promise<string> => {
  const outPath = resolve(out ?? defaultOutDir(targetDir));
  // Validate the report destination before creating it. Canonical paths
  // keep symlink aliases from bypassing the target boundary.
  const canonical = await canonicalizeReportPath(outPath);
  requireOutsideTarget(targetDir, canonical);
  await assertReportDestination(canonical, { includeHistory: true });
  await mkdir(outPath, { recursive: true });
  const outDir = await realpath(outPath);
  // Recheck the path used after mkdir in case an ancestor changed after the
  // pre-creation boundary check.
  requireOutsideTarget(targetDir, outDir);
  await assertReportDestination(outDir, { includeHistory: true });
  return outDir;
};

/** Canonical dirs, report-dir boundary and detector wiring. */
const planScan = async (resolved: ResolvedInput, io: Io): Promise<ScanPlan> => {
  const { config } = resolved;
  const targetDir = await realpath(resolved.targetDir);
  const outDir = await createOutDir(targetDir, config.out);
  const tracked = (await listTrackedFiles(targetDir)).filter(
    (entry) => !isInsideDir(outDir, entry.absPath),
  );
  const built = buildDetectors(
    detectorInput(
      { ...resolved, targetDir },
      {
        streams: config.streams,
        trackedPaths: new Set(tracked.map((entry) => entry.path)),
        env: io.env,
      },
    ),
  );
  return { targetDir, outDir, built };
};

type Fingerprint = ReturnType<typeof buildRequestFingerprint>;
type ScanConfig = ResolvedInput["config"];

interface ReportHistoryInput {
  readonly resolved: ResolvedInput;
  readonly plan: ScanPlan;
  readonly central: CentralRun;
  readonly fingerprint: Fingerprint;
  readonly headSha: string | undefined;
  readonly startedAt: number;
}

/** Report-local findings.db snapshot combined with the central row. */
const openReportHistory = (input: ReportHistoryInput): RunHistory => {
  const local = openRunHistory(input.plan.outDir, {
    scanId: input.central.scanId,
    owner: input.central.owner,
    targetDir: input.plan.targetDir,
    headSha: input.headSha,
    config: input.resolved.config,
    configHash: input.fingerprint.configHash,
    request: input.fingerprint.request,
    startedAt: input.startedAt,
  });
  return combineRunHistory(input.central, local);
};

const cacheFor = (config: ScanConfig, io: Io): CacheStore =>
  config.cacheEnabled
    ? createFileCacheStore(config.cacheDir, (line) => {
        io.err(`warning: ${line}\n`);
      })
    : createNullCacheStore();

interface RunSession {
  readonly plan: ScanPlan;
  readonly fingerprint: Fingerprint;
  readonly history: RunHistory;
  readonly printer: ReturnType<typeof createProgressPrinter>;
}

interface OpenRunSessionInput {
  readonly resolved: ResolvedInput;
  readonly io: Io;
  readonly central: CentralRun;
  readonly resources: StateCell<ScanResources>;
}

/** Workspace + fingerprint + both history sinks + progress printer. Each
 * opened resource lands in `resources` as soon as it exists so the
 * finally-block cleanup sees the same set the old inline body did. */
const openRunSession = async ({
  resolved,
  io,
  central,
  resources,
}: OpenRunSessionInput): Promise<RunSession> => {
  const plan = await planScan(resolved, io);
  resources.set({ ...resources.get(), built: plan.built });
  const fingerprint = buildRequestFingerprint(resolved, plan.built, {
    env: io.env,
  });
  const { targetDir } = plan;
  const headSha = await gitHeadSha(targetDir);
  const startedAt = Date.now();
  const { config } = resolved;
  central.openScan(centralScanInput({ targetDir, headSha, config, fingerprint, startedAt }));
  resources.set({ ...resources.get(), scanOpened: true });
  const history = openReportHistory({ resolved, plan, central, fingerprint, headSha, startedAt });
  resources.set({ ...resources.get(), history });
  // The TTY renderer emits its own overwrite codes (\r + ESC[K) — it
  // needs the unfiltered channel; every byte it interpolates is a
  // counter or an internal/config-validated id, never external text.
  const printer = createProgressPrinter(io.rawOut ?? io.out, io.isTty);
  resources.set({ ...resources.get(), printer });
  return { plan, fingerprint, history, printer };
};

/** A completed full scan with endpoint pins is the insurance ADR 0023 asks
 * for: remember when it happened, never fail the run over the bookkeeping. */
const recordFullScan = async (resolved: ResolvedInput, io: Io): Promise<void> => {
  if (resolved.piPinSource !== "endpoint" || resolved.config.cacheEnabled) {
    return;
  }
  await writeFullScanMark(fullScanDir(io.env), Date.now()).catch((error: unknown) => {
    io.err(`warning: cannot record the full scan date: ${String(error)}\n`);
  });
};

interface PreparedScanOptions {
  readonly io: Io;
  readonly controller: AbortController;
  readonly central: CentralRun;
  readonly baseline?: BaselineOptions | undefined;
}

const executeSession = async (
  resolved: ResolvedInput,
  session: RunSession,
  { io, controller, baseline }: PreparedScanOptions,
): Promise<number> => {
  const { config } = resolved;
  // Pins taken from the endpoint: cache writes wait for the end-of-run probe.
  const pinned = pinnedCacheOf(resolved.piPinGuard, cacheFor(config, io));
  const {
    outcome,
    assessment,
    suppressed = 0,
  } = await executeScan({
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
    ...(baseline === undefined ? {} : { baseline }),
  });
  await pinned?.settle(io);
  if (assessment.kind === "completed") await recordFullScan(resolved, io);
  return exitCodeFor(config, outcome, { assessment, baseline, suppressed, io });
};

/** Runs a fully-resolved scan; owns its resources for the call duration. */
export const runPreparedScan = async (
  resolved: ResolvedInput,
  { io, controller, central, baseline }: PreparedScanOptions,
): Promise<number> => {
  const resources = createStateCell(newScanResources());
  try {
    const session = await openRunSession({ resolved, io, central, resources });
    return await executeSession(resolved, session, { io, controller, central, baseline });
  } catch (error) {
    failScanHistory(resources, central);
    throw error;
  } finally {
    await closeScanResources(resources, io);
  }
};
