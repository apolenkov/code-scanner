// Demo modes, credential requirements and environment planning.
/// <reference types="node" />

export const DEMO_CREDENTIAL_VARS = [
  "AGW_API_KEY",
  "AGW_USER_ID",
  "DEMO_CONFIG_PATH",
  "AGW_BASE_URL",
] as const;

export type DemoCredentialVar = (typeof DEMO_CREDENTIAL_VARS)[number];
export type DemoMode = "full" | "local";

export interface DemoPlan {
  readonly mode: DemoMode;
  readonly streams: readonly string[];
  readonly missingCredentials: readonly DemoCredentialVar[];
  readonly credentialEnv: Readonly<Record<string, string>>;
}

const FULL_DEMO_STREAMS = ["agw", "oss", "pi"] as const;

export const planDemoRun = (mode: DemoMode, env: NodeJS.ProcessEnv): DemoPlan => {
  if (mode === "local") {
    return {
      mode,
      streams: ["oss"],
      missingCredentials: [],
      credentialEnv: {},
    };
  }

  const missingCredentials = DEMO_CREDENTIAL_VARS.filter((name) => (env[name] ?? "").trim() === "");
  return {
    mode,
    streams: FULL_DEMO_STREAMS,
    missingCredentials,
    credentialEnv:
      missingCredentials.length === 0
        ? {
            AGW_API_KEY: env.AGW_API_KEY ?? "",
            AGW_USER_ID: env.AGW_USER_ID ?? "",
            DEMO_CONFIG_PATH: env.DEMO_CONFIG_PATH ?? "",
            AGW_BASE_URL: env.AGW_BASE_URL ?? "",
          }
        : {},
  };
};

export const parseDemoMode = (value: string | undefined): DemoMode => {
  if (value === undefined) return "full";
  if (value === "full" || value === "local") return value;
  throw new Error(`unknown demo mode: ${value}`);
};

export const missingCredentialsError = (missing: readonly DemoCredentialVar[]): string =>
  `Demo preflight failed: missing required environment variable${missing.length === 1 ? "" : "s"}: ${missing.join(", ")}`;

export const EXTERNAL_STREAMS_WARNING =
  "Demo will send synthetic fixture text to the configured AGW and Pi services.";
