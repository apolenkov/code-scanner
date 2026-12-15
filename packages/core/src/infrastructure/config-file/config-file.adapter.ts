// Config-file adapter (spec cli-contract-config "Configuration file"): reads and
// strictly validates code-scanner.config.json. Strict JSON, optional
// schemaVersion (must equal the current schema), unknown keys / wrong
// types / out-of-range values are rejected with a ConfigFileError that
// names the offending key — the CLI maps it to exit 2. A missing file is
// NOT an error: readConfigFile returns undefined and the run proceeds on
// defaults.
//
// Validation lives in config-file-parse.ts (no I/O there); the
// `customDetectors` sub-schema lives in custom-specs.ts — it mirrors
// the CustomDetectorConfig parser in @codescan/detectors (core cannot
// import detectors; the dependency direction would invert).

import { basename } from "node:path";

import type { ScanFileConfig } from "../../application/safe-diagnostic/scan-config.js";
import { readBoundedText } from "../git-discovery/read-bounded.js";
import { configFileError } from "./config-file.error.js";
import { parseConfigFile } from "./config-file-parse.js";

export { ConfigFileError } from "./config-file.error.js";
export { CONFIG_SCHEMA_VERSION, parseConfigFile } from "./config-file-parse.js";

export const CONFIG_FILE_NAME = "code-scanner.config.json";

export interface ConfigFileDeps {
  /** Reads the file as UTF-8 text; injectable for tests. */
  readonly read: (path: string) => Promise<string>;
}

const MAX_CONFIG_BYTES = 1_048_576;

const readBounded = (path: string): Promise<string> =>
  readBoundedText(path, MAX_CONFIG_BYTES, "config file must be a regular file up to 1 MiB");

const nodeDeps: ConfigFileDeps = { read: readBounded };

const isEnoent = (error: unknown): boolean =>
  typeof error === "object" && error !== null && (error as { code?: unknown }).code === "ENOENT";

const describeError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Reads and validates a config file. Missing file → undefined (the run
 * falls back to defaults; spec cli-contract-config). Every other failure —
 * unreadable file, bad JSON, invalid key — is a ConfigFileError.
 */
export const readConfigFile = async (
  path: string,
  deps: ConfigFileDeps = nodeDeps,
): Promise<ScanFileConfig | undefined> => {
  const text = await deps.read(path).catch((error: unknown) => {
    if (isEnoent(error)) {
      return undefined;
    }
    throw configFileError(basename(path), describeError(error), {
      cause: error,
    });
  });
  if (text === undefined) {
    return undefined;
  }
  return parseConfigFile(text, path);
};
