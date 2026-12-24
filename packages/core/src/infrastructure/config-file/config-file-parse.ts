// Strict validation of code-scanner.config.json content — the parse half
// of the config-file adapter. Key sets, shape guards, section parsers and
// the root assembly; no I/O (the adapter reads the file).
//
// Validators use expression style (`guard ? value : bad(...)`, `return
// bad(...)`) — a bare `bad()` statement does NOT narrow types under the
// native compiler.

import { basename } from "node:path";

import { isMaskEdge } from "../../application/fusion-mask/masking.service.js";
import type { ScanFileConfig } from "../../application/scan-config/scan-config.js";
import { SCAN_CONFIG_ROOT_KEYS } from "../../application/scan-config/scan-config-keys.js";
import { isRecord } from "../../domain/finding/finding.js";
import { withOptionalField } from "../../domain/optional-field.js";
import { badConfig, configFileError } from "./config-file.error.js";
import { parsePiSection } from "./config-file-parse-pi.js";
import { piModeField, piTriageThresholdField } from "./config-file-parse-removed.js";
import { piThinkingField } from "./config-file-parse-thinking.js";
import { parseCustomDetectors } from "./custom-specs.js";

export const CONFIG_SCHEMA_VERSION = 1;

const CONCURRENCY_MAX = 128;

const ROOT_KEYS = new Set<string>(SCAN_CONFIG_ROOT_KEYS);
const CONCURRENCY_KEYS = new Set(["agw", "pi", "ossWorkers", "files"]);
const CACHE_KEYS = new Set(["enabled", "dir"]);

const bad = badConfig;

const POSITIVE_INT = "must be a positive integer";
const MUST_BE_OBJECT = "must be an object";

const checkKeys = (
  raw: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  prefix: string,
): void => {
  Object.keys(raw)
    .filter((key) => !allowed.has(key))
    .forEach((key) => bad(`${prefix}${key}`, "is not a known config key"));
};

const isPositiveInt = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value > 0;

const PI_BATCH_MAX_FILES_MAX = 64;

const booleanField = (
  raw: Record<string, unknown>,
  key: string,
  label: string = key,
): boolean | undefined => {
  const value = raw[key];
  if (value === undefined) return undefined;
  return typeof value === "boolean" ? value : bad(label, "must be a boolean");
};

interface BoundedIntSpec {
  readonly key: string;
  readonly max: number;
  readonly label?: string;
}

const boundedIntField = (
  raw: Record<string, unknown>,
  spec: BoundedIntSpec,
): number | undefined => {
  const value = raw[spec.key];
  if (value === undefined) return undefined;
  return isPositiveInt(value) && value <= spec.max
    ? value
    : bad(spec.label ?? spec.key, `must be an integer in 1..${String(spec.max)}`);
};

const stringField = (
  raw: Record<string, unknown>,
  key: string,
  label: string = key,
): string | undefined => {
  const value = raw[key];
  if (value === undefined) return undefined;
  return typeof value === "string" && value.trim() !== ""
    ? value
    : bad(label, "must be a non-empty string");
};

const positiveIntField = (raw: Record<string, unknown>, key: string): number | undefined => {
  const value = raw[key];
  if (value === undefined) return undefined;
  return isPositiveInt(value) ? value : bad(key, POSITIVE_INT);
};

const maskEdgeField = (raw: Record<string, unknown>): ScanFileConfig["maskEdge"] => {
  const value = raw.maskEdge;
  if (value === undefined) return undefined;
  return isMaskEdge(value) ? value : bad("maskEdge", "must be an integer in 0..2");
};

const parseStreams = (raw: unknown): readonly string[] => {
  const list = Array.isArray(raw) ? raw : bad("streams", "must be an array of stream names");
  return list.map((entry, index): string =>
    typeof entry === "string" && entry.trim() !== ""
      ? entry
      : bad(`streams[${String(index)}]`, "must be a non-empty string"),
  );
};

const concurrencyValue = (raw: Record<string, unknown>, key: string): number | undefined =>
  boundedIntField(raw, { key, max: CONCURRENCY_MAX, label: `concurrency.${key}` });

const parseConcurrency = (raw: unknown): NonNullable<ScanFileConfig["concurrency"]> => {
  const obj = isRecord(raw) ? raw : bad("concurrency", MUST_BE_OBJECT);
  checkKeys(obj, CONCURRENCY_KEYS, "concurrency.");
  const agw = concurrencyValue(obj, "agw");
  const pi = concurrencyValue(obj, "pi");
  const ossWorkers = concurrencyValue(obj, "ossWorkers");
  const files = concurrencyValue(obj, "files");
  return {
    ...(agw === undefined ? {} : { agw }),
    ...(pi === undefined ? {} : { pi }),
    ...(ossWorkers === undefined ? {} : { ossWorkers }),
    ...(files === undefined ? {} : { files }),
  };
};

const parseCache = (raw: unknown): NonNullable<ScanFileConfig["cache"]> => {
  const obj = isRecord(raw) ? raw : bad("cache", MUST_BE_OBJECT);
  checkKeys(obj, CACHE_KEYS, "cache.");
  const enabled = booleanField(obj, "enabled", "cache.enabled");
  const dir = stringField(obj, "dir", "cache.dir");
  return {
    ...(enabled === undefined ? {} : { enabled }),
    ...(dir === undefined ? {} : { dir }),
  };
};

const optSub = <K extends string, V>(
  key: K,
  raw: Record<string, unknown>,
  parse: (value: unknown) => V,
): Readonly<Partial<Record<K, V>>> =>
  withOptionalField(key, raw[key] === undefined ? undefined : parse(raw[key]));

const schemaVersionField = (raw: Record<string, unknown>): number | undefined => {
  const value = raw.schemaVersion;
  if (value === undefined) return undefined;
  if (value === CONFIG_SCHEMA_VERSION) return CONFIG_SCHEMA_VERSION;
  return bad(
    "schemaVersion",
    `must be ${String(CONFIG_SCHEMA_VERSION)} (this build reads schemaVersion ${String(CONFIG_SCHEMA_VERSION)})`,
  );
};

const piBatchMaxFilesField = (raw: Record<string, unknown>): number | undefined =>
  boundedIntField(raw, { key: "piBatchMaxFiles", max: PI_BATCH_MAX_FILES_MAX });

const parseRoot = (raw: Record<string, unknown>): ScanFileConfig => {
  checkKeys(raw, ROOT_KEYS, "");
  return {
    ...withOptionalField("schemaVersion", schemaVersionField(raw)),
    ...optSub("streams", raw, parseStreams),
    ...optSub("concurrency", raw, parseConcurrency),
    ...withOptionalField("maxFileBytes", positiveIntField(raw, "maxFileBytes")),
    ...withOptionalField("maskEdge", maskEdgeField(raw)),
    ...optSub("cache", raw, parseCache),
    ...withOptionalField("domainsFile", stringField(raw, "domainsFile")),
    ...withOptionalField("namesFile", stringField(raw, "namesFile")),
    ...withOptionalField("piMaxFiles", positiveIntField(raw, "piMaxFiles")),
    ...withOptionalField("piBatch", booleanField(raw, "piBatch")),
    ...withOptionalField("piBatchMaxFiles", piBatchMaxFilesField(raw)),
    ...withOptionalField("piBatchMaxInputTokens", positiveIntField(raw, "piBatchMaxInputTokens")),
    ...withOptionalField("piWindowTokens", positiveIntField(raw, "piWindowTokens")),
    ...withOptionalField("piThinking", piThinkingField(raw)),
    ...withOptionalField("piMode", piModeField(raw)),
    ...withOptionalField("piTriageThreshold", piTriageThresholdField(raw)),
    ...withOptionalField("fioTaskTimeoutMs", positiveIntField(raw, "fioTaskTimeoutMs")),
    ...withOptionalField("out", stringField(raw, "out")),
    // Removed (ADR 0009): accepted as a bare presence marker; the CLI
    // rejects it in an explicit --config and ignores it in a repo config.
    ...withOptionalField("laya", raw.laya),
    ...(raw.pi === undefined ? {} : parsePiSection(raw.pi)),
    ...optSub("customDetectors", raw, parseCustomDetectors),
  };
};

/** Strictly parses code-scanner.config.json content. Throws
 * ConfigFileError naming the key on unknown keys, wrong types and
 * out-of-range values; `source` is used only in error text. */
const parseJson = (json: string, fileKey: string): unknown => {
  try {
    return JSON.parse(json) as unknown;
  } catch (error) {
    throw configFileError(fileKey, "is not valid JSON", {
      cause: error,
    });
  }
};

export const parseConfigFile = (json: string, source: string): ScanFileConfig => {
  const fileKey = basename(source);
  const raw = parseJson(json, fileKey);
  if (!isRecord(raw)) {
    return bad(fileKey, "must be a JSON object");
  }
  return parseRoot(raw);
};
