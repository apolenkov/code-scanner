// Declarative custom-detector shapes (spec detector-custom), split from
// scan-config.ts to keep that file inside the line budget.

import type { FindingKind } from "../../domain/baseline/finding-kind.js";

/** Shared fields of a `customDetectors` entry (spec detector-custom). */
export interface CustomDetectorSpecBase {
  /** Unique stream id — becomes a legal `--streams` value. */
  readonly id: string;
  /** Per-detector concurrency cap (1..128). */
  readonly concurrency?: number;
  /** Per-call deadline in ms. */
  readonly timeoutMs?: number;
  /** Header name → env variable holding its value (never the secret
   * itself — the config file must not carry credentials). */
  readonly headersEnv?: Readonly<Record<string, string>>;
}

/** `command` transport: spawn argv without a shell, file text on stdin,
 * verdict-shaped JSONL on stdout. */
export interface CustomCommandSpec extends CustomDetectorSpecBase {
  readonly kind: "command";
  /** Executable name or path — spawned as argv[0], never via shell. */
  readonly command: string;
  readonly args: readonly string[];
}

/** `http` transport: POST {path, text} → {entities:[...]}. */
export interface CustomHttpSpec extends CustomDetectorSpecBase {
  readonly kind: "http";
  /** http(s) URL receiving one POST per file. */
  readonly endpoint: string;
  /** Response `type` → FindingKind; "*" is the fallback key. */
  readonly kindMap: Readonly<Record<string, FindingKind>>;
}

/** Declarative custom-detector declaration (spec detector-custom) —
 * validated entries feed the custom factory unchanged; the detector package
 * re-exports these types under its CustomDetectorConfig names. */
export type CustomDetectorSpec = CustomCommandSpec | CustomHttpSpec;
