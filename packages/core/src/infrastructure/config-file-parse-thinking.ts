// `piThinking` config field (spec detector-pi-agent): one of the pi
// reasoning levels. Expression style, like the sibling validators.

import {
  isPiThinkingLevel,
  PI_THINKING_LEVELS,
  type PiThinkingLevel,
} from "../application/pi-thinking.js";
import { badConfig } from "./config-file.error.js";

export const piThinkingField = (
  raw: Record<string, unknown>,
): PiThinkingLevel | undefined => {
  const value = raw.piThinking;
  return value === undefined || isPiThinkingLevel(value)
    ? value
    : badConfig(
        "piThinking",
        `must be one of ${PI_THINKING_LEVELS.join(", ")}`,
      );
};
