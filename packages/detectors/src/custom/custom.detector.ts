// Custom detector factory (spec detector-custom): a validated
// `customDetectors` entry becomes a Detector-shaped stream — command or
// http transport — emitting RawFindingInput for the shared pipeline
// (masking, fusion, attribution, cache work untouched downstream).
// scan() never throws: transport failures are typed error results,
// unverifiable/unmapped wire items are per-file diagnostics (the bodies
// live in custom-scan-command.ts / custom-scan-http.ts).

import type { Detector } from "@codescan/core";

import type { CustomSpawnFn } from "./command/command.adapter.js";
import { customCommandEnv } from "./command/command.adapter.js";
import { scanCommand } from "./command/custom-scan-command.js";
import type { CustomDetectorConfig } from "./custom-config.js";
import { customDetectorVersion } from "./custom-config.js";
import { scanHttp } from "./http/custom-scan-http.js";
import type { CustomFetch } from "./http/http.adapter.js";
import { resolveRequestHeaders } from "./http/http.adapter.js";

export type CustomDetector = Detector;

export interface CustomDetectorDeps {
  /** Test seam — scripted fetch. */
  readonly fetchImpl?: CustomFetch;
  /** Test seam — fake child process. */
  readonly spawnImpl?: CustomSpawnFn;
  /** Env map for headersEnv resolution (default process.env). */
  readonly envImpl?: NodeJS.ProcessEnv;
  /** Working directory of a command child: the directory of the trusted
   * `--config` file (spec detector-custom). Unused by http detectors. */
  readonly cwd: string;
}

/**
 * Builds a custom Detector stream from a validated config (see core's
 * parseCustomDetectors). Env references in headersEnv are resolved eagerly —
 * a missing env var throws CustomError(custom-missing-env) naming the var
 * and detector id at construction, which is the preflight boundary the
 * CLI turns into exit 2.
 */
export const createCustomDetector = (
  config: CustomDetectorConfig,
  deps: CustomDetectorDeps,
): Detector => {
  const version = customDetectorVersion(config);
  const env = deps.envImpl ?? process.env;
  if (config.kind === "command") {
    const childEnv = customCommandEnv(config.headersEnv, env);
    return {
      id: config.id,
      version,
      ...(config.concurrency === undefined ? {} : { concurrency: config.concurrency }),
      scan: (input) =>
        scanCommand(input, config, {
          childEnv,
          cwd: deps.cwd,
          version,
          spawnImpl: deps.spawnImpl,
        }),
    };
  }
  const headers = resolveRequestHeaders(config.headersEnv, env, config.id);
  return {
    id: config.id,
    version,
    ...(config.concurrency === undefined ? {} : { concurrency: config.concurrency }),
    scan: (input) => scanHttp({ input, config, headers, version, fetchImpl: deps.fetchImpl }),
  };
};
