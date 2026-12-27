// Pi spawn contract for a single file (spec detector-pi-agent:
// "Tool-less spawn contract"). This module owns the argv/env/profile
// side: fixed flags, the bundled slim profile copied into an ephemeral
// dir, and the env allowlist. The process-run machine itself lives in
// pi-run.ts and is re-exported here so the detector keeps one import.

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export * from "./pi-run/pi-run.js";

import { type PiProviderConfig, type PiThinkingLevel, validPiBaseUrl } from "@codescan/core";

const PI_FIXED_ARGS = [
  "--mode",
  "json",
  "-p",
  "--no-session",
  "--no-tools",
  "--no-extensions",
  "--no-skills",
  "--no-context-files",
  "--no-approve",
] as const;

/** Path to the bundled slim profile — resolved relative to the package
 * source or built dist, with assets copied by the detectors build step. */
export const piProfileDir = (): string =>
  fileURLToPath(new URL("../../pi-profile/", import.meta.url));

/** The repository-owned DLP skill file (`code-secret-scan`) loaded via
 * `--skill`. */
export const piSkillPath = (): string =>
  fileURLToPath(new URL("./code-secret-scan.md", import.meta.url));

/** The batch-mode skill (`code-secret-scan-batch`) — loaded through the
 * same single `--skill` flag in place of the per-file one. */
export const piBatchSkillPath = (): string =>
  fileURLToPath(new URL("./code-secret-scan-batch.md", import.meta.url));

/** Env allowlist for the pi process (spec: PI_CODING_AGENT_DIR, the
 * configured key variable, PI_OFFLINE=1, PATH, HOME — nothing else). */
export const piProcessEnv = (
  profileDir: string,
  apiKeyEnv: string,
  env: NodeJS.ProcessEnv = process.env,
): Record<string, string> =>
  Object.fromEntries(
    [
      ["PI_CODING_AGENT_DIR", profileDir],
      [apiKeyEnv, env[apiKeyEnv]],
      ["PI_OFFLINE", "1"],
      ["PATH", env.PATH],
      ["HOME", env.HOME],
    ].filter((entry): entry is [string, string] => typeof entry[1] === "string"),
  );

export const piSpawnArgs = (
  skillPath: string,
  thinking: PiThinkingLevel = "low",
): readonly string[] => [...PI_FIXED_ARGS, "--thinking", thinking, "--skill", skillPath];

const PROFILE_FILES = ["settings.json", "models.json"] as const;

type Json = Record<string, unknown>;

const asJson = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};

/** The bundled profile files are templates (one provider, one model, the key
 * variable as `$API_KEY_ENV`); the configured base URL, provider id, model id and key
 * variable are substituted here and nowhere else. Never throws on shape:
 * a template without the expected provider/model stays as it is. */
const renderTemplateModels = (
  templateModels: Json,
  provider: PiProviderConfig,
): readonly unknown[] => {
  const entries: readonly unknown[] = Array.isArray(templateModels.models)
    ? templateModels.models
    : [];
  return entries.map((entry: unknown, index: number) =>
    index === 0 ? { ...asJson(entry), id: provider.modelId, name: provider.modelId } : entry,
  );
};

const checkedAddress = (provider: PiProviderConfig): string => {
  if (!validPiBaseUrl(provider.baseUrl)) {
    throw new Error("Set the Pi model address in pi.baseUrl in the trusted --config");
  }
  return provider.baseUrl;
};

export const renderPiProfile = (
  settings: unknown,
  models: unknown,
  provider: PiProviderConfig,
): { readonly settings: Json; readonly models: Json } => {
  const baseUrl = checkedAddress(provider);
  const renderedSettings: Json = {
    ...asJson(settings),
    defaultProvider: provider.providerId,
    defaultModel: provider.modelId,
  };
  const root = asJson(models);
  const [template] = Object.values(asJson(root.providers));
  const templateModels = asJson(template);
  return {
    settings: renderedSettings,
    models: {
      ...root,
      providers: {
        [provider.providerId]: {
          ...templateModels,
          name: provider.providerId,
          baseUrl,
          apiKey: `$${provider.apiKeyEnv}`,
          models: renderTemplateModels(templateModels, provider),
        },
      },
    },
  };
};

/** Reads the bundled profile templates and renders them for `provider`. */
export const loadPiProfile = async (
  profileDir: string,
  provider: PiProviderConfig,
): Promise<{ readonly settings: Json; readonly models: Json }> => {
  const [settings, models] = await Promise.all(
    PROFILE_FILES.map(async (file): Promise<unknown> =>
      JSON.parse(await readFile(join(profileDir, file), "utf8")),
    ),
  );
  return renderPiProfile(settings, models, provider);
};

/**
 * Rendered copy of the slim profile in a temp directory. pi writes runtime
 * state (auth.json, models-store.json) into PI_CODING_AGENT_DIR — the repo
 * profile must stay pristine, and parallel processes must not share
 * state. The cost of rendering two JSON files is negligible next to a
 * model call. The caller must remove the directory afterwards.
 */
export const prepareEphemeralProfile = async (
  profileDir: string,
  provider: PiProviderConfig,
): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), "codescan-pi-profile-"));
  try {
    const rendered = await loadPiProfile(profileDir, provider);
    await Promise.all([
      writeFile(join(dir, "settings.json"), `${JSON.stringify(rendered.settings, null, 2)}\n`),
      writeFile(join(dir, "models.json"), `${JSON.stringify(rendered.models, null, 2)}\n`),
    ]);
  } catch (error) {
    // A half-staged profile must not linger; the error stays primary even
    // if the removal itself fails.
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
  return dir;
};

export const removeEphemeralProfile = (dir: string): Promise<void> =>
  rm(dir, { recursive: true, force: true });
