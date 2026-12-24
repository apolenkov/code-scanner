// Declarative custom-detector config (spec detector-custom): a
// `customDetectors` entry in code-scanner.config.json becomes a Detector
// stream without core changes. The config types are the core contract
// (re-exported under the detector names); the strict schema is validated
// upstream by core's parseCustomDetectors. This module owns the
// detector-version material.
//
// Secret values MUST NOT live in config: headersEnv maps a header name to
// the env var that carries the value, never the value itself.

import type {
  CustomCommandSpec,
  CustomDetectorSpec,
  CustomDetectorSpecBase,
  CustomHttpSpec,
} from "@codescan/core";
import { compareStrings, sha256Hex, sortedStrings } from "@codescan/core";

/** Shared declaration fields (spec: id, headersEnv, concurrency, timeoutMs). */
export type CustomDetectorConfigBase = CustomDetectorSpecBase;

/** `command` transport: spawn argv without a shell, file text on stdin,
 * JSONL verdicts on stdout. */
export type CustomCommandConfig = CustomCommandSpec;

/** `http` transport: POST {path, text} → {entities:[...]}. */
export type CustomHttpConfig = CustomHttpSpec;

export type CustomDetectorConfig = CustomDetectorSpec;

/** Adapter release baked into Detector.version — bump on wire/behavior changes. */
export const CUSTOM_ADAPTER_VERSION = "custom@0.1.0";

const VERSION_HASH_HEX = 16;

/** Env var names the detector needs (headersEnv values), sorted — the
 * preflight checklist for the composition root. */
export const requiredEnvVars = (config: CustomDetectorConfig): readonly string[] =>
  sortedStrings([...new Set(Object.values(config.headersEnv ?? {}))]);

const sortedRecord = (
  record: Readonly<Record<string, string>> | undefined,
): Record<string, string> =>
  Object.fromEntries([...Object.entries(record ?? {})].sort(([a], [b]) => compareStrings(a, b)));

/**
 * Detector.version for a custom stream: adapter version + config id +
 * hash of the wire-relevant config material (transport target, args,
 * kindMap, header/env names — never secret values, which are not in the
 * config). The hash keeps the cache key honest when the service contract
 * changes without an id bump.
 */
export const customDetectorVersion = (config: CustomDetectorConfig): string => {
  const material = JSON.stringify({
    ...(config.kind === "command"
      ? { command: config.command, args: config.args }
      : { endpoint: config.endpoint, kindMap: sortedRecord(config.kindMap) }),
    headersEnv: sortedRecord(config.headersEnv),
    concurrency: config.concurrency ?? null,
    timeoutMs: config.timeoutMs ?? null,
  });
  return `${CUSTOM_ADAPTER_VERSION}:${config.id}:${sha256Hex(material).slice(0, VERSION_HASH_HEX)}`;
};
