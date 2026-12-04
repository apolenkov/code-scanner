// Pi reasoning level (spec detector-pi-agent, requirement "Isolated pi run"):
// the `--thinking` value of the pi process. Weaker levels are faster but
// may miss findings, so a non-default level is operator-chosen (trusted
// `--config` only) and enters the config hash.

export const PI_THINKING_LEVELS = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;

export type PiThinkingLevel = (typeof PI_THINKING_LEVELS)[number];

/** The level a run uses when the config sets none. */
export const DEFAULT_PI_THINKING: PiThinkingLevel = "low";

const LEVELS: ReadonlySet<unknown> = new Set(PI_THINKING_LEVELS);

export const isPiThinkingLevel = (value: unknown): value is PiThinkingLevel =>
  LEVELS.has(value);
