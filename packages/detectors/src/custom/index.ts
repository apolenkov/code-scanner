// Public surface of the custom-detector stream: config types +
// detector factory + error codes (schema validation lives in core's
// parseCustomDetectors). Adapter contract types are re-exported
// (integrators implement against them); helper functions stay unexported —
// stream isolation keeps them from leaking into other detectors' namespace.
export type { CustomCommandOptions, CustomCommandResult } from "./command-jsonl/command.adapter.js";
export type { CustomJsonlResult } from "./command-jsonl/command-jsonl.js";
export * from "./command-jsonl/custom.detector.js";
export * from "./command-jsonl/custom.errors.js";
export * from "./command-jsonl/custom-config.js";
export type {
  CustomHttpEntity,
  CustomHttpOptions,
  CustomHttpResult,
} from "./excerpt-verify/http.adapter.js";
