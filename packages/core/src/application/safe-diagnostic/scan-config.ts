// Scan configuration contract (spec cli-contract-config "Configuration file",
// design D8): the pure half of the config layer — the file shape,
// built-in defaults, and the CLI-flag > config-file > default merge.
// No I/O in this layer: reading/validating the JSON file lives in
// infrastructure/config-file.adapter.ts; flag parsing lives in apps/cli.

import { DEFAULT_DETECTOR_IDS, DETECTOR_IDS } from "../../domain/baseline/finding-kind.js";
import { DEFAULT_CACHE_DIR } from "../cache-deferred/cache.port.js";
import type { CustomDetectorSpec } from "../cache-deferred/custom-detector-spec.js";
import type { MaskEdge } from "../masking.service.js";
import type { PiFileConfig, PiProviderFileConfig } from "../pi-coverage/pi-provider.js";
import type { PiThinkingLevel } from "../pi-coverage/pi-thinking.js";
import type { ScanConcurrency } from "../scan-stream-control/scan-types.js";

export type {
  CustomCommandSpec,
  CustomDetectorSpec,
  CustomDetectorSpecBase,
  CustomHttpSpec,
} from "../cache-deferred/custom-detector-spec.js";

/** Built-in internal-domain seed (spec cli-contract-config "Internal domain
 * sources") — the single source: the oss detector falls back to it, and the
 * composition root unions it with --domains-file and NO_PROXY-derived
 * suffixes. */
export const INTERNAL_DOMAIN_SEED: readonly string[] = [
  "northwind.example",
  "contoso.example",
  "fabrikam.example",
];

const KIB = 1024;

export const DEFAULT_MAX_FILE_BYTES = KIB * KIB;
export const DEFAULT_AGW_CONCURRENCY = 8;
export const DEFAULT_PI_CONCURRENCY = 8;
export const DEFAULT_OSS_CONCURRENCY = 4;
/** File reads/decodes are cheap I/O — a wider lane than the streams. */
export const DEFAULT_FILES_CONCURRENCY = 16;
/** The validated shape of code-scanner.config.json (schemaVersion 1).
 * Every field is optional — a partial file merges over the defaults. */
export interface ScanFileConfig {
  /** Present in a versioned file; validated to the current schema. */
  readonly schemaVersion?: number;
  readonly streams?: readonly string[];
  readonly concurrency?: {
    readonly agw?: number;
    readonly pi?: number;
    readonly ossWorkers?: number;
    readonly files?: number;
  };
  readonly maxFileBytes?: number;
  /** Visible characters at each edge of a masked excerpt (0..2, spec
   * finding-model "excerpt masking"); 2 when absent. Trusted `--config`
   * only: a repo-local file is stripped with a warning, like every other
   * knob that changes what a report discloses. */
  readonly maskEdge?: MaskEdge;
  readonly cache?: {
    readonly enabled?: boolean;
    readonly dir?: string;
  };
  readonly domainsFile?: string;
  readonly namesFile?: string;
  readonly piMaxFiles?: number;
  /** Pi batching toggle — several small files per Pi call; on by default
   * (ADR 0011), `false` opts out. Trusted `--config` only; a repo-local
   * file is stripped with a warning, like every other mode/coverage
   * knob. */
  readonly piBatch?: boolean;
  /** Files per Pi sub-batch (1..64); detector default applies when absent. */
  readonly piBatchMaxFiles?: number;
  /** Input-token budget of one Pi sub-batch (> 0); detector default
   * applies when absent. */
  readonly piBatchMaxInputTokens?: number;
  /** Token estimate above which Pi scans a file in windows (> 0; spec
   * detector-pi-agent-windows, windows for files over the context); detector
   * default applies when absent. */
  readonly piWindowTokens?: number;
  /** `pi --thinking` level (spec detector-pi-agent); trusted `--config`
   * only, `low` when absent. */
  readonly piThinking?: PiThinkingLevel;
  /** Removed (ADR 0009): parsed only so the CLI can reject them. */
  readonly piMode?: "full" | "triage";
  readonly piTriageThreshold?: number;
  /** Per-file FIO task deadline in ms (detector default applies when
   * absent — 30_000). Config-file only; no CLI flag. */
  readonly fioTaskTimeoutMs?: number;
  readonly out?: string;
  /** Removed (ADR 0009): kept as a bare presence marker so the CLI can
   * reject it in an explicit `--config`. */
  readonly laya?: unknown;
  readonly pi?: PiFileConfig;
  readonly piProvider?: PiProviderFileConfig;
  readonly customDetectors?: readonly CustomDetectorSpec[];
}

/** CLI flag overrides — already parsed/typed by the args layer. A flag
 * present at all (even at a "wrong" level, e.g. global --concurrency)
 * belongs to the CLI tier of the precedence chain. */
export interface ScanFlagOverrides {
  readonly streams?: readonly string[];
  /** Rescales the built-in defaults for every stream (1..128). */
  readonly concurrency?: number;
  readonly agwConcurrency?: number;
  readonly piConcurrency?: number;
  readonly piMaxFiles?: number;
  /** Pi batching flag pair: `--pi-batch` sets true (explicit no-op while
   * the mode is default-on), `--no-pi-batch` sets false; the sub-batch
   * bounds stay file-only. */
  readonly piBatch?: boolean;
  readonly maxFileBytes?: number;
  /** `--mask-edge`: visible characters at each excerpt edge (0..2). */
  readonly maskEdge?: MaskEdge;
  readonly noCache?: boolean;
  readonly reveal?: boolean;
  readonly noFail?: boolean;
  /** `--allow-check-errors`: flag-only, like noFail; never a config key. */
  readonly allowCheckErrors?: boolean;
  /** `--fail-on-skip`: flag-only, like noFail; never a config key. */
  readonly failOnSkip?: boolean;
  readonly out?: string;
  readonly domainsFile?: string;
  readonly namesFile?: string;
}

/** The fully-resolved scan knobs the composition root consumes. */
export interface ResolvedScanConfig {
  readonly streams: readonly string[];
  readonly maxFileBytes: number;
  readonly concurrency: ScanConcurrency;
  readonly cacheEnabled: boolean;
  readonly cacheDir: string;
  readonly reveal: boolean;
  readonly noFail: boolean;
  /** `--allow-check-errors`: check errors do not set exit code 3. */
  readonly allowCheckErrors: boolean;
  /** `--fail-on-skip`: skipped files set exit code 3. */
  readonly failOnSkip: boolean;
  /** Excerpt mask width; absent means the default (2). */
  readonly maskEdge?: MaskEdge;
  readonly out?: string;
  readonly domainsFile?: string;
  readonly namesFile?: string;
  readonly piMaxFiles?: number;
  /** Pi batching — on by default (ADR 0011); `false` is the explicit
   * opt-out that restores the per-file identity byte-for-byte. */
  readonly piBatch: boolean;
  readonly piBatchMaxFiles?: number;
  readonly piBatchMaxInputTokens?: number;
  readonly piWindowTokens?: number;
  readonly piThinking?: PiThinkingLevel;
  readonly fioTaskTimeoutMs?: number;
  /** `pi` config-file deployment pins (trusted `--config` only). */
  readonly pi?: PiFileConfig;
  readonly piProvider?: PiProviderFileConfig;
  readonly customDetectors: readonly CustomDetectorSpec[];
}

/** Injectable defaults — the composition root passes a machine-aware
 * `oss` (min(cores-1,4) via the detector's own defaultWorkerCount). */
export interface ScanDefaults {
  readonly streams: readonly string[];
  readonly maxFileBytes: number;
  readonly concurrency: ScanConcurrency;
  readonly cacheDir: string;
}

export const SCAN_DEFAULTS: ScanDefaults = {
  streams: DEFAULT_DETECTOR_IDS,
  maxFileBytes: DEFAULT_MAX_FILE_BYTES,
  concurrency: {
    agw: DEFAULT_AGW_CONCURRENCY,
    pi: DEFAULT_PI_CONCURRENCY,
    oss: DEFAULT_OSS_CONCURRENCY,
    files: DEFAULT_FILES_CONCURRENCY,
  },
  cacheDir: DEFAULT_CACHE_DIR,
};

const pick = <T>(candidates: readonly (T | undefined)[]): T | undefined =>
  candidates.find((candidate) => candidate !== undefined);

/**
 * Merge precedence (spec cli-contract-config): a specific CLI flag beats the
 * matching config key, which beats the built-in default. The global
 * `--concurrency` flag is NOT a per-stream override — it rescales the
 * defaults tier, so a file pin like `concurrency.pi=2` still beats it
 * (design D6: "global --concurrency rescales the defaults").
 */
const resolveConcurrency = (
  flags: ScanFlagOverrides,
  file: ScanFileConfig | undefined,
  defaults: ScanDefaults,
): ScanConcurrency => ({
  agw:
    pick([flags.agwConcurrency, file?.concurrency?.agw, flags.concurrency]) ??
    defaults.concurrency.agw,
  pi:
    pick([flags.piConcurrency, file?.concurrency?.pi, flags.concurrency]) ??
    defaults.concurrency.pi,
  oss: pick([file?.concurrency?.ossWorkers, flags.concurrency]) ?? defaults.concurrency.oss,
  files: pick([file?.concurrency?.files, flags.concurrency]) ?? defaults.concurrency.files,
});

const withOpt = <K extends string, V>(
  key: K,
  value: V | undefined,
): Readonly<Partial<Record<K, V>>> => {
  if (value === undefined) {
    return {} as Partial<Record<K, V>>;
  }
  return { [key]: value } as Record<K, V>;
};

type OptionalResolvedFields = Partial<
  Pick<
    ResolvedScanConfig,
    | "out"
    | "domainsFile"
    | "namesFile"
    | "piMaxFiles"
    | "piBatchMaxFiles"
    | "piBatchMaxInputTokens"
    | "piWindowTokens"
    | "piThinking"
    | "fioTaskTimeoutMs"
    | "pi"
    | "piProvider"
  >
>;

const resolvePathFields = (
  flags: ScanFlagOverrides,
  file: ScanFileConfig | undefined,
): OptionalResolvedFields => ({
  ...withOpt("out", pick([flags.out, file?.out])),
  ...withOpt("domainsFile", pick([flags.domainsFile, file?.domainsFile])),
  ...withOpt("namesFile", pick([flags.namesFile, file?.namesFile])),
  ...withOpt("piMaxFiles", pick([flags.piMaxFiles, file?.piMaxFiles])),
});

const resolvePiFields = (file: ScanFileConfig | undefined): OptionalResolvedFields => ({
  ...withOpt("piBatchMaxFiles", file?.piBatchMaxFiles),
  ...withOpt("piBatchMaxInputTokens", file?.piBatchMaxInputTokens),
  ...withOpt("piWindowTokens", file?.piWindowTokens),
  ...withOpt("piThinking", file?.piThinking),
  ...withOpt("fioTaskTimeoutMs", file?.fioTaskTimeoutMs),
  ...withOpt("pi", file?.pi),
  ...withOpt("piProvider", file?.piProvider),
});

/** Optional pass-through fields — each present only when some tier set it. */
const resolveOptionalFields = (
  flags: ScanFlagOverrides,
  file: ScanFileConfig | undefined,
): OptionalResolvedFields => ({
  ...resolvePathFields(flags, file),
  ...resolvePiFields(file),
});

/**
 * Merge precedence (spec cli-contract-config): a specific CLI flag beats the
 * matching config key, which beats the built-in default. The global
 * `--concurrency` flag is NOT a per-stream override — it rescales the
 * defaults tier, so a file pin like `concurrency.pi=2` still beats it
 * (design D6: "global --concurrency rescales the defaults").
 */
export const resolveScanConfig = (
  flags: ScanFlagOverrides,
  file: ScanFileConfig | undefined,
  defaults: ScanDefaults = SCAN_DEFAULTS,
): ResolvedScanConfig => ({
  streams: pick([flags.streams, file?.streams]) ?? defaults.streams,
  maxFileBytes: pick([flags.maxFileBytes, file?.maxFileBytes]) ?? defaults.maxFileBytes,
  concurrency: resolveConcurrency(flags, file, defaults),
  cacheEnabled: flags.noCache === true ? false : (file?.cache?.enabled ?? true),
  cacheDir: file?.cache?.dir ?? defaults.cacheDir,
  piBatch: pick([flags.piBatch, file?.piBatch]) ?? true,
  reveal: flags.reveal === true,
  noFail: flags.noFail === true,
  allowCheckErrors: flags.allowCheckErrors === true,
  failOnSkip: flags.failOnSkip === true,
  ...resolveOptionalFields(flags, file),
  ...withOpt("maskEdge", pick([flags.maskEdge, file?.maskEdge])),
  customDetectors: file?.customDetectors ?? [],
});

/** Stream names legal in `--streams`/config: built-in detector ids plus
 * every id declared in `customDetectors` (spec detector-custom). */
export const knownStreamNames = (
  customDetectors: readonly CustomDetectorSpec[],
): readonly string[] => [...DETECTOR_IDS, ...customDetectors.map((spec) => spec.id)];

/** Names in `streams` that resolve to no detector — each one is reported
 * (spec: unknown values → exit 2 naming the key). */
export const unknownStreamNames = (
  streams: readonly string[],
  customDetectors: readonly CustomDetectorSpec[],
): readonly string[] => {
  const known = new Set(knownStreamNames(customDetectors));
  return streams.filter((name) => !known.has(name));
};
