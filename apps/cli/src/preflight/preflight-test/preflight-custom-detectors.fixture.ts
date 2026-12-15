import type { CustomDetectorSpec } from "@codescan/core";

import type { PreflightInput } from "../preflight.js";

export const disabledDetectorInput: Pick<PreflightInput, "customDetectors"> = {
  customDetectors: [
    {
      id: "disabled-command",
      kind: "command",
      command: "synthetic-checker",
      args: [],
      headersEnv: { Authorization: "SYNTHETIC_MISSING_KEY" },
    },
    {
      id: "disabled-http",
      kind: "http",
      endpoint: "https://disabled.invalid/check",
      headersEnv: { Authorization: "SYNTHETIC_MISSING_KEY" },
      kindMap: {},
    },
  ],
};

export const httpCheckDetector = (endpoint: string): CustomDetectorSpec => ({
  id: "http-check",
  kind: "http",
  endpoint,
  kindMap: {},
});

export const extcheckHttpDetector: CustomDetectorSpec = {
  id: "extcheck",
  kind: "http",
  endpoint: "https://extcheck.example/check",
  headersEnv: { "X-Api-Key": "EXTCHECK_API_KEY" },
  kindMap: { "*": "agw-entity" },
};

export const linterCommandDetector: CustomDetectorSpec = {
  id: "linter",
  kind: "command",
  command: "corp-lint",
  args: [],
};

export const customCommandDetector: CustomDetectorSpec = {
  id: "mine",
  kind: "command",
  command: "my-detector",
  args: [],
};
