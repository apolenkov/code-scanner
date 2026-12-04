// Environment variables that feed the request fingerprint (hash only,
// never stored): a changed credential or endpoint must not reuse a cache
// entry or resume from another service.

import { compareStrings } from "@codescan/core";

import type { ResolvedInput } from "./scan-input.js";

/** The base URL joins only when set, so fingerprints of URL-less (older)
 * scans stay stable. */
const agwEnvNames = (
  env: Readonly<Record<string, string | undefined>>,
): readonly string[] => [
  "AGW_API_KEY",
  "AGW_USER_ID",
  ...(env.AGW_BASE_URL === undefined ? [] : ["AGW_BASE_URL"]),
];

const customEnvNames = (resolved: ResolvedInput): readonly string[] =>
  resolved.customSpecs
    .filter((spec) => resolved.config.streams.includes(spec.id))
    .flatMap((spec) => [
      ...(spec.kind === "command" ? ["PATH", "HOME"] : []),
      ...Object.values(spec.headersEnv ?? {}),
    ]);

export const selectedEnvPairs = (
  resolved: ResolvedInput,
  env: Readonly<Record<string, string | undefined>>,
): readonly (readonly [string, string | null])[] => {
  const { streams } = resolved.config;
  const names = new Set<string>([
    ...(streams.includes("agw") ? agwEnvNames(env) : []),
    ...(streams.includes("pi")
      ? [
          ...(resolved.config.piProvider?.apiKeyEnv === undefined
            ? []
            : [resolved.config.piProvider.apiKeyEnv]),
          "PATH",
          "HOME",
        ]
      : []),
    ...customEnvNames(resolved),
  ]);
  return [...names]
    .sort(compareStrings)
    .map((name) => [name, env[name] ?? null]);
};
