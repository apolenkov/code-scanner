// Public surface of the custom-detector stream: config types +
// detector factory + error codes (schema validation lives in core's
// parseCustomDetectors). Adapter contract types are re-exported
// (integrators implement against them); helper functions stay unexported —
// stream isolation keeps them from leaking into other detectors' namespace.
export type { CustomCommandOptions, CustomCommandResult } from "./command/command.adapter.js";
export type { CustomJsonlResult } from "./command/command-jsonl.js";
export * from "./custom.detector.js";
export * from "./custom.errors.js";
export * from "./custom-config.js";
export type { CustomHttpEntity, CustomHttpOptions, CustomHttpResult } from "./http/http.adapter.js";
