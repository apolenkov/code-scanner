// Strict validation of code-scanner.config.json content — the parse half
// of the config-file adapter. Key sets, shape guards, section parsers and
// the root assembly; no I/O (the adapter reads the file).
//
// Validators use expression style (`guard ? value : bad(...)`, `return
// bad(...)`) — a bare `bad()` statement does NOT narrow types under the
// native compiler.

import { basename } from "node:path";

import { isMaskEdge } from "../application/masking.service.js";
import type { ScanFileConfig } from "../application/scan-config.js";
import { isRecord } from "../domain/finding.js";
import { badConfig } from "./config-file.error.js";
import { ConfigFileError } from "./config-file.error.js";
import { parsePiSection } from "./config-file-parse-pi.js";
import { parsePiGate } from "./config-file-parse-pigate.js";
import {
  piModeField,
  piTriageThresholdField,
} from "./config-file-parse-removed.js";
import { piThinkingField } from "./config-file-parse-thinking.js";
import { parseCustomDetectors } from "./custom-specs.js";

export const CONFIG_SCHEMA_VERSION = 1;

const CONCURRENCY_MAX = 128;

const ROOT_KEYS = new Set([
  "schemaVersion",
  "streams",
  "concurrency",
  "maxFileBytes",
  "maskEdge",
  "cache",
  "domainsFile",
  "namesFile",
  "piMaxFiles",
  "piBatch",
  "piBatchMaxFiles",
  "piBatchMaxInputTokens",
  "piWindowTokens",
  "piThinking",
  "piMode",
  "piTriageThreshold",
  "fioTaskTimeoutMs",
  "out",
  "laya",
  "piGate",
  "pi",
  "customDetectors",
]);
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
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) {
      bad(`${prefix}${key}`, "is not a known config key");
    }
  }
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
  return value === undefined
    ? undefined
    : typeof value === "boolean"
      ? value
      : bad(label, "must be a boolean");
};

const boundedIntField = (
  raw: Record<string, unknown>,
  key: string,
  max: number,
  label: string = key,
): number | undefined => {
  const value = raw[key];
  return value === undefined
    ? undefined
    : isPositiveInt(value) && value <= max
      ? value
      : bad(label, `must be an integer in 1..${max}`);
};

const stringField = (
  raw: Record<string, unknown>,
  key: string,
  label: string = key,
): string | undefined => {
  const value = raw[key];
  return value === undefined
    ? undefined
    : typeof value === "string" && value.trim() !== ""
      ? value
      : bad(label, "must be a non-empty string");
};

const positiveIntField = (
  raw: Record<string, unknown>,
  key: string,
): number | undefined => {
  const value = raw[key];
  return value === undefined
    ? undefined
    : isPositiveInt(value)
      ? value
      : bad(key, POSITIVE_INT);
};

const maskEdgeField = (
  raw: Record<string, unknown>,
): ScanFileConfig["maskEdge"] => {
  const value = raw.maskEdge;
  return value === undefined
    ? undefined
    : isMaskEdge(value)
      ? value
      : bad("maskEdge", "must be an integer in 0..2");
};

const parseStreams = (raw: unknown): readonly string[] => {
  const list = Array.isArray(raw)
    ? raw
    : bad("streams", "must be an array of stream names");
  return list.map((entry, index): string =>
    typeof entry === "string" && entry.trim() !== ""
      ? entry
      : bad(`streams[${index}]`, "must be a non-empty string"),
  );
};

const concurrencyValue = (
  raw: Record<string, unknown>,
  key: string,
): number | undefined =>
  boundedIntField(raw, key, CONCURRENCY_MAX, `concurrency.${key}`);

const parseConcurrency = (
  raw: unknown,
): NonNullable<ScanFileConfig["concurrency"]> => {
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

const withOpt = <K extends string, V>(
  key: K,
  value: V | undefined,
): Readonly<Partial<Record<K, V>>> => {
  if (value === undefined) {
    return {} as Partial<Record<K, V>>;
  }
  return { [key]: value } as Record<K, V>;
};

const optSub = <K extends string, V>(
  key: K,
  raw: Record<string, unknown>,
  parse: (value: unknown) => V,
): Readonly<Partial<Record<K, V>>> =>
  withOpt(key, raw[key] === undefined ? undefined : parse(raw[key]));

const schemaVersionField = (
  raw: Record<string, unknown>,
): number | undefined =>
  raw.schemaVersion === undefined
    ? undefined
    : raw.schemaVersion === CONFIG_SCHEMA_VERSION
      ? CONFIG_SCHEMA_VERSION
      : bad(
          "schemaVersion",
          `must be ${CONFIG_SCHEMA_VERSION} (this build reads schemaVersion ${CONFIG_SCHEMA_VERSION})`,
        );

const parseRoot = (raw: Record<string, unknown>): ScanFileConfig => {
  checkKeys(raw, ROOT_KEYS, "");
  return {
    ...withOpt("schemaVersion", schemaVersionField(raw)),
    ...optSub("streams", raw, parseStreams),
    ...optSub("concurrency", raw, parseConcurrency),
    ...withOpt("maxFileBytes", positiveIntField(raw, "maxFileBytes")),
    ...withOpt("maskEdge", maskEdgeField(raw)),
    ...optSub("cache", raw, parseCache),
    ...withOpt("domainsFile", stringField(raw, "domainsFile")),
    ...withOpt("namesFile", stringField(raw, "namesFile")),
    ...withOpt("piMaxFiles", positiveIntField(raw, "piMaxFiles")),
    ...withOpt("piBatch", booleanField(raw, "piBatch")),
    ...withOpt(
      "piBatchMaxFiles",
      boundedIntField(raw, "piBatchMaxFiles", PI_BATCH_MAX_FILES_MAX),
    ),
    ...withOpt(
      "piBatchMaxInputTokens",
      positiveIntField(raw, "piBatchMaxInputTokens"),
    ),
    ...withOpt("piWindowTokens", positiveIntField(raw, "piWindowTokens")),
    ...withOpt("piThinking", piThinkingField(raw)),
    ...withOpt("piMode", piModeField(raw)),
    ...withOpt("piTriageThreshold", piTriageThresholdField(raw)),
    ...withOpt("fioTaskTimeoutMs", positiveIntField(raw, "fioTaskTimeoutMs")),
    ...withOpt("out", stringField(raw, "out")),
    // Removed (ADR 0009): accepted as a bare presence marker; the CLI
    // rejects it in an explicit --config and ignores it in a repo config.
    ...withOpt("laya", raw.laya),
    // `piGate: false` is the explicit opt-out of implicit (env/config)
    // addresses — it reaches the parsed config verbatim.
    ...(raw.piGate === false
      ? { piGate: false as const }
      : optSub("piGate", raw, parsePiGate)),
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
    throw new ConfigFileError(fileKey, "is not valid JSON", {
      cause: error,
    });
  }
};

export const parseConfigFile = (
  json: string,
  source: string,
): ScanFileConfig => {
  const fileKey = basename(source);
  const raw = parseJson(json, fileKey);
  if (!isRecord(raw)) {
    return bad(fileKey, "must be a JSON object");
  }
  return parseRoot(raw);
};
