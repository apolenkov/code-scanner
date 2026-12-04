// Declarative custom-detector config (spec detector-custom): a
// `customDetectors` entry in code-scanner.config.json becomes a Detector
// stream without core changes. This module owns the config TYPES and the
// detector-version material — the strict schema is validated upstream by
// core's parseCustomDetectors (a second validator lived here once;
// it drifted and was deleted — the detector receives an already-validated
// config).
//
// Secret values MUST NOT live in config: headersEnv maps a header name to
// the env var that carries the value, never the value itself.

import type { FindingKind } from "@codescan/core";
import { compareStrings, sha256Hex, sortedStrings } from "@codescan/core";

/** Shared declaration fields (spec: id, headersEnv, concurrency, timeoutMs). */
export interface CustomDetectorConfigBase {
  /** Unique stream id — becomes the DetectorId / `--streams` value. */
  readonly id: string;
  /** In-flight calls cap for this stream (1..128); enforced by the run's
   * semaphore, kept here so the composition root can wire it. */
  readonly concurrency?: number;
  /** Per-call deadline in ms. */
  readonly timeoutMs?: number;
  /** Header name → env var name. For `http` the resolved value becomes a
   * request header; for `command` the env var is allowlisted into the
   * child process. Values (secrets) never appear in config. */
  readonly headersEnv?: Readonly<Record<string, string>>;
}

/** `command` transport: spawn argv without a shell, file text on stdin,
 * JSONL verdicts on stdout. */
export interface CustomCommandConfig extends CustomDetectorConfigBase {
  readonly kind: "command";
  /** Binary name or absolute path — spawned as argv[0], never via shell. */
  readonly command: string;
  readonly args: readonly string[];
}

/** `http` transport: POST {path, text} → {entities:[...]}. */
export interface CustomHttpConfig extends CustomDetectorConfigBase {
  readonly kind: "http";
  /** http(s) URL receiving one POST per file. */
  readonly endpoint: string;
  /** Response `type` → FindingKind; "*" is the fallback key. */
  readonly kindMap: Readonly<Record<string, FindingKind>>;
}

export type CustomDetectorConfig = CustomCommandConfig | CustomHttpConfig;

/** Adapter release baked into Detector.version — bump on wire/behavior changes. */
export const CUSTOM_ADAPTER_VERSION = "custom@0.1.0";

const VERSION_HASH_HEX = 16;

/** Env var names the detector needs (headersEnv values), sorted — the
 * preflight checklist for the composition root. */
export const requiredEnvVars = (
  config: CustomDetectorConfig,
): readonly string[] =>
  sortedStrings([...new Set(Object.values(config.headersEnv ?? {}))]);

const sortedRecord = (
  record: Readonly<Record<string, string>> | undefined,
): Record<string, string> =>
  Object.fromEntries(
    [...Object.entries(record ?? {})].sort(([a], [b]) => compareStrings(a, b)),
  );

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
