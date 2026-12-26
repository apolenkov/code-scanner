import type { ResolvedInput } from "../../scan-command/scan-input.js";

type FingerprintConfig = Pick<
  ResolvedInput["config"],
  "streams" | "maxFileBytes" | "cacheDir" | "piBatch" | "piProvider"
>;

type FingerprintInputs = Pick<ResolvedInput, "customSpecs" | "internalDomains" | "roster">;

// Synthetic resolved input, independent of production config defaults.
export const fingerprintInput = (
  config: FingerprintConfig,
  inputs?: FingerprintInputs,
): ResolvedInput => ({
  config: {
    streams: config.streams,
    maxFileBytes: config.maxFileBytes,
    concurrency: { files: 1, agw: 1, pi: 1, oss: 1 },
    cacheEnabled: true,
    cacheDir: config.cacheDir,
    reveal: false,
    noFail: false,
    allowCheckErrors: false,
    failOnSkip: false,
    piBatch: config.piBatch,
    ...(config.piProvider === undefined ? {} : { piProvider: config.piProvider }),
    customDetectors: inputs?.customSpecs ?? [],
  },
  customSpecs: inputs?.customSpecs ?? [],
  configDir: "/cfg",
  targetDir: "/repo",
  internalDomains: inputs?.internalDomains ?? [],
  roster: inputs?.roster ?? [],
  inputNotices: [],
});
