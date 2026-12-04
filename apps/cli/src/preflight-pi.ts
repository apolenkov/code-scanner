// The pi fields of a preflight input, from the resolved configuration.

import { piPinsOf, type ResolvedScanConfig } from "@codescan/core";

import type { PreflightInput } from "./preflight.js";

export const piPreflightFields = (
  config: ResolvedScanConfig,
): Pick<PreflightInput, "piPinned" | "piProvider"> => ({
  piPinned: piPinsOf(config.pi) !== undefined,
  ...(config.piProvider === undefined ? {} : { piProvider: config.piProvider }),
});
