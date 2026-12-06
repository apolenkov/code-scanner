// Scan input resolution (spec cli-contract): config file → merge →
// validation → domains/roster loading. A `number` result means the
// error was already reported to io and is the process exit code.

import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

import type {
  CustomDetectorSpec,
  PiGateStatus,
  ResolvedScanConfig,
  ScanFileConfig,
} from "@codescan/core";
import {
  CONFIG_FILE_NAME,
  ConfigFileError,
  INTERNAL_DOMAIN_SEED,
  internalDomainsFromEnv,
  piProviderOf,
  readConfigFile,
} from "@codescan/core";
import {
  PI_DOMAIN_HINT_MAX_DOMAINS,
  selectPiDomains,
} from "@codescan/detectors";
import { defaultHistoryPath } from "@codescan/history";

import type { ScanArgs } from "./args.js";
import { EXIT_ERROR } from "./exit-codes.js";
import type { Io } from "./io.js";
import { resolvePiGateDefault } from "./pi/gate-default.js";
import type { PiGateProbe } from "./pi/gate-probe.js";
import {
  gateEnvUrl,
  mergeScanConfig,
  untrustedFileConfig,
} from "./scan-input-merge.js";

export { UNKNOWN_STREAMS_MESSAGE } from "./scan-input-merge.js";

export interface ResolvedInput {
  readonly config: ResolvedScanConfig;
  readonly customSpecs: readonly CustomDetectorSpec[];
  readonly targetDir: string;
  /** Directory of the `--config` file: cwd of custom command detectors and
   * their preflight probe. Without --config it is the parent of the launch
   * dir and unused (customDetectors and cache.dir are stripped). */
  readonly configDir: string;
  readonly internalDomains: readonly string[];
  readonly roster: readonly string[];
  /** The gate's state for this run (spec pi-classifier-gate
   * "autodetection") — resolved once here, reported verbatim. */
  readonly piGateStatus: PiGateStatus;
  /** One-time run-input warnings (gate, Pi domain hint) — emitted once per
   * run, never repeated. */
  readonly gateNotices: readonly string[];
  /** Where the Pi pins came from, when there are any (preflight prints it,
   * never the values). */
  readonly piPinSource?: "endpoint" | "config";
  /** Set when the pins were taken from the endpoint: asks it again after the
   * run and says whether it is still the same deployment (ADR 0023). */
  readonly piPinGuard?: () => Promise<PinCheck>;
}

/** The end-of-run pin check: the same deployment, another one, or no
 * answer — the latter carries the probe's fixed reason (never a value), so
 * the operator can tell a network failure from a load-balanced endpoint. */
export type PinCheck = "same" | "changed" | { readonly unconfirmed: string };

const resolveConfigPath = (args: ScanArgs, targetDir: string): string =>
  args.configPath === undefined
    ? resolve(targetDir, CONFIG_FILE_NAME)
    : resolve(args.configPath);

const readLines = async (path: string): Promise<readonly string[]> =>
  (await readFile(path, "utf8"))
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");

/** A `cache.dir` pinned by a trusted `--config` resolves against that
 * file's directory; the built-in default lives under the central data
 * dir (next to history.db), so a scanned worktree can never plant
 * poisoned cache entries or a symlink redirect into the corpus path. */
const resolveCacheDir = (
  configDir: string,
  trusted: ScanFileConfig | undefined,
  io: Io,
  deps?: ResolveInputDeps,
): string => {
  if (trusted?.cache?.dir === undefined) {
    const root =
      deps?.dataDir ??
      dirname(io.env.CODESCAN_HISTORY_PATH ?? defaultHistoryPath());
    return join(root, "cache");
  }
  return resolve(configDir, trusted.cache.dir);
};

export interface ResolveInputDeps {
  /** Central data dir override (UI passes its historyPath's dir so
   * isolated stores get isolated caches). Defaults to the history
   * location from env or `~/.code-scanner`. */
  readonly dataDir?: string;
  /** Service-probe seam for tests — defaults to the two-stage HTTP
   * probe (spec pi-classifier-gate "autodetection"). */
  readonly piGateProbe?: PiGateProbe;
  /** @testOnly Trusted-config seam — supplied verbatim instead of the
   * file read + trust strip to inject a pinned deployment in tests. */
  readonly trustedConfig?: ScanFileConfig;
  /** The scan command cannot start a pi stream without the `pi` section
   * (preflight names the fields), so it skips the gate probe for it. The
   * dashboard keeps its standalone gate checks when started without --config. */
  readonly requirePiProvider?: boolean;
}

/** Reads the config file; undefined = absent (defaults apply — spec
 * cli-contract). Any other failure reports to io and yields undefined
 * through the `failed` flag so the caller can distinguish "absent" from
 * "unreadable". */
const readScanConfigFile = async (
  args: ScanArgs,
  targetDir: string,
  io: Io,
): Promise<{
  readonly file: ScanFileConfig | undefined;
  readonly ok: boolean;
}> => {
  try {
    return {
      file: await readConfigFile(resolveConfigPath(args, targetDir)),
      ok: true,
    };
  } catch (error) {
    const detail =
      error instanceof ConfigFileError
        ? `${error.key} ${error.message}`
        : String(error);
    io.err(`config error: ${detail}\n`);
    return { file: undefined, ok: false };
  }
};

/** Seed + --domains-file + env domains, deduplicated in order. */
const loadInternalDomains = async (
  config: ResolvedScanConfig,
  env: NodeJS.ProcessEnv,
): Promise<readonly string[]> => {
  const domainsFileEntries =
    config.domainsFile === undefined ? [] : await readLines(config.domainsFile);
  return [
    ...new Set([
      ...INTERNAL_DOMAIN_SEED,
      ...domainsFileEntries,
      ...internalDomainsFromEnv(env),
    ]),
  ];
};

/** Counts only — the dropped values are untrusted text and stay out of
 * stderr. Silent unless the pi stream runs and something was cut. */
const piDomainNotices = (
  streams: readonly string[],
  domains: readonly string[],
): readonly string[] => {
  if (!streams.includes("pi")) return [];
  const { invalid, truncated } = selectPiDomains(domains);
  return [
    ...(invalid === 0
      ? []
      : [
          `warning: ${invalid} internal-domain value(s) are not domain names and were not sent to Pi`,
        ]),
    ...(truncated === 0
      ? []
      : [
          `warning: ${truncated} internal domain(s) exceed the limit of ${PI_DOMAIN_HINT_MAX_DOMAINS} and were not sent to Pi`,
        ]),
  ];
};

/** The gate verdict plus the config it applies to — the merged gate is
 * replaced wholesale so a refused default never reaches a run. */
const gateAppliedConfig = (
  merged: ResolvedScanConfig,
  gate: Awaited<ReturnType<typeof resolvePiGateDefault>>,
): ResolvedScanConfig => {
  const { piGate: _mergedPiGate, ...restConfig } = merged;
  return {
    ...restConfig,
    ...(gate.piGate === undefined ? {} : { piGate: gate.piGate }),
  };
};

/** Default-on decision (spec pi-classifier-gate "autodetection"): the
 * merged address becomes a gate only when the service answers and an
 * implicit address is pinned. */
const gateVerdict = (
  args: ScanArgs,
  trusted: ScanFileConfig | undefined,
  merged: ResolvedScanConfig,
  envUrl: string | undefined,
  io: Io,
  deps?: ResolveInputDeps,
): ReturnType<typeof resolvePiGateDefault> =>
  resolvePiGateDefault({
    flags: args.flags,
    file: trusted,
    resolved: merged.piGate,
    envUrl,
    env: io.env,
    streams:
      deps?.requirePiProvider === true &&
      piProviderOf(merged.piProvider) === undefined
        ? merged.streams.filter((id) => id !== "pi")
        : merged.streams,
    ...(deps?.piGateProbe === undefined ? {} : { probe: deps.piGateProbe }),
  });

const finishInput = async (
  args: ScanArgs,
  targetDir: string,
  configDir: string,
  trusted: ScanFileConfig | undefined,
  envUrl: string | undefined,
  merged: ResolvedScanConfig,
  io: Io,
  deps?: ResolveInputDeps,
): Promise<ResolvedInput> => {
  const gate = await gateVerdict(args, trusted, merged, envUrl, io, deps);
  const config = {
    ...gateAppliedConfig(merged, gate),
    cacheDir: resolveCacheDir(configDir, trusted, io, deps),
  };
  const internalDomains = await loadInternalDomains(config, io.env);
  const roster =
    config.namesFile === undefined ? [] : await readLines(config.namesFile);
  return {
    config,
    customSpecs: config.customDetectors,
    targetDir,
    configDir,
    internalDomains,
    roster,
    piGateStatus: gate.status,
    gateNotices: [
      ...gate.notices,
      ...piDomainNotices(config.streams, internalDomains),
    ],
  };
};

/** Reads + validates + merges the config; a number result means the
 * error was already reported and is the process exit code. */
export const resolveInput = async (
  args: ScanArgs,
  io: Io,
  deps?: ResolveInputDeps,
): Promise<ResolvedInput | number> => {
  const targetDir = resolve(args.target);
  const { file, ok } = await readScanConfigFile(args, targetDir, io);
  if (!ok) {
    return EXIT_ERROR;
  }
  // Without --config customDetectors and cache.dir are stripped, so this
  // fallback (the launch dir's parent) is never used as a command cwd.
  const configDir = dirname(resolve(args.configPath ?? "."));
  const trusted = deps?.trustedConfig ?? untrustedFileConfig(args, file, io);
  const envUrl = gateEnvUrl(args.flags, trusted, io.env);
  const merged = mergeScanConfig(args, trusted, io, envUrl);
  return "exitCode" in merged
    ? merged.exitCode
    : finishInput(
        args,
        targetDir,
        configDir,
        trusted,
        envUrl,
        merged.config,
        io,
        deps,
      );
};
