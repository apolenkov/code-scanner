// `pi` section of code-scanner.config.json (spec detector-pi-agent-limits): pins a
// deployment, one of two ways. Self-contained so the parser module stays inside
// the file budget.

import {
  PI_PROVIDER_FIELDS,
  type PiProviderFileConfig,
  validPiBaseUrl,
} from "../../application/pi/pi-provider.js";
import type { ScanFileConfig } from "../../application/scan-config/scan-config.js";
import { isRecord } from "../../domain/finding/finding.js";
import { badConfig } from "./config-file.error.js";
import { SAFE_PIN } from "./config-file-parse-pin.js";

const bad = badConfig;
const MANUAL_PINS = ["modelRevision", "routeFingerprint"] as const;
const PROVIDER_KEYS = PI_PROVIDER_FIELDS;
const PIN_KEYS: ReadonlySet<string> = new Set([...MANUAL_PINS, "pinFromEndpoint"]);
const PI_KEYS: ReadonlySet<string> = new Set([...PROVIDER_KEYS, ...PIN_KEYS]);

/** Provider and model ids become JSON strings of the temporary pi profile and
 * a `--model` identity; a conservative identifier syntax keeps them inert. */
const PROVIDER_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/+@-]{0,99}$/;
/** `apiKeyEnv` names the variable whose value goes to the profile address as
 * a bearer key: an upper-case identifier, never an operator variable. */
const API_KEY_ENV = /^[A-Z][A-Z0-9_]*$/;
const OPERATOR_ENV_NAMES: ReadonlySet<string> = new Set([
  "PATH",
  "HOME",
  "SHELL",
  "USER",
  "LOGNAME",
  "PWD",
  "TMPDIR",
  "LANG",
  "TERM",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
]);
const OPERATOR_ENV_PREFIXES = [
  "NODE_",
  "NPM_",
  "CODE_SCANNER_",
  "PI_",
  "LD_",
  "DYLD_",
  "GIT_",
  "SSH_",
  "AWS_",
] as const;
const isOperatorEnv = (name: string): boolean =>
  OPERATOR_ENV_NAMES.has(name) || OPERATOR_ENV_PREFIXES.some((prefix) => name.startsWith(prefix));

const checkKeys = (raw: Record<string, unknown>): void => {
  Object.keys(raw)
    .filter((key) => !PI_KEYS.has(key))
    .forEach((key) => bad(`pi.${key}`, "unknown key"));
};

/** Either the operator attests both identity fields (mandatory together: a
 * partial pin silently keeps the other half "unknown" and disables reuse
 * anyway — fail closed on a malformed pin rather than a reuse policy nobody
 * asked for), or `pinFromEndpoint: true` asks the CLI to take them from what
 * the endpoint reports (ADR 0023). The two ways exclude each other. */
const parsePins = (obj: Record<string, unknown>): NonNullable<ScanFileConfig["pi"]> => {
  if (obj.pinFromEndpoint !== undefined) {
    if (obj.pinFromEndpoint !== true) {
      bad("pi.pinFromEndpoint", "must be the literal true");
    }
    const manual = MANUAL_PINS.filter((key) => obj[key] !== undefined);
    if (manual.length > 0) {
      bad(
        "pi.pinFromEndpoint",
        `cannot be combined with ${manual.join(" and ")} — use either the endpoint or manual pins`,
      );
    }
    return { pinFromEndpoint: true };
  }
  const pin = (key: (typeof MANUAL_PINS)[number]): string => {
    const value = obj[key];
    return typeof value === "string" && SAFE_PIN.test(value)
      ? value
      : bad(`pi.${key}`, "must be a safe pin identifier (1..128 chars)");
  };
  return {
    modelRevision: pin("modelRevision"),
    routeFingerprint: pin("routeFingerprint"),
  };
};

interface ProviderFieldSpec {
  readonly key: (typeof PROVIDER_KEYS)[number];
  readonly syntax: RegExp;
  readonly hint: string;
}

const providerField = (
  obj: Record<string, unknown>,
  spec: ProviderFieldSpec,
): string | undefined => {
  const value = obj[spec.key];
  if (value === undefined) return undefined;
  return typeof value === "string" && spec.syntax.test(value)
    ? value
    : bad(`pi.${spec.key}`, spec.hint);
};

const apiKeyEnvField = (obj: Record<string, unknown>): string | undefined => {
  const value = providerField(obj, {
    key: "apiKeyEnv",
    syntax: API_KEY_ENV,
    hint: "must be an upper-case environment variable name ([A-Z][A-Z0-9_]*)",
  });
  return value !== undefined && isOperatorEnv(value)
    ? bad("pi.apiKeyEnv", `${value} is an operator variable, not an API key variable`)
    : value;
};

const modelAddress = (baseUrl: unknown): string | undefined => {
  if (baseUrl !== undefined && !validPiBaseUrl(baseUrl)) {
    return bad(
      "pi.baseUrl",
      "set the model address in the trusted --config: HTTPS (HTTP only on loopback), no placeholder, credentials, query or fragment",
    );
  }
  return baseUrl;
};

const parseProvider = (obj: Record<string, unknown>): PiProviderFileConfig => {
  const baseUrl = modelAddress(obj.baseUrl);
  const providerId = providerField(obj, {
    key: "providerId",
    syntax: PROVIDER_ID,
    hint: "must be a provider identifier (1..64 chars: letters, digits, . _ -)",
  });
  const apiKeyEnv = apiKeyEnvField(obj);
  const modelId = providerField(obj, {
    key: "modelId",
    syntax: MODEL_ID,
    hint: "must be a model identifier (1..100 chars: letters, digits, . _ : / + @ -)",
  });
  return {
    ...(baseUrl === undefined ? {} : { baseUrl }),
    ...(providerId === undefined ? {} : { providerId }),
    ...(apiKeyEnv === undefined ? {} : { apiKeyEnv }),
    ...(modelId === undefined ? {} : { modelId }),
  };
};

export interface ParsedPiSection {
  readonly pi?: NonNullable<ScanFileConfig["pi"]>;
  readonly piProvider?: PiProviderFileConfig;
}

/** The whole `pi` section: provider fields (any subset — preflight names the
 * missing ones) plus the optional deployment pins. A section with provider
 * fields and no pin key declares no pins. */
export const parsePiSection = (raw: unknown): ParsedPiSection => {
  const obj = isRecord(raw) ? raw : bad("pi", "must be an object");
  checkKeys(obj);
  const provider = parseProvider(obj);
  const hasProvider = PROVIDER_KEYS.some((key) => obj[key] !== undefined);
  const hasPin = Object.keys(obj).some((key) => PIN_KEYS.has(key));
  return {
    ...(hasProvider ? { piProvider: provider } : {}),
    ...(hasPin || !hasProvider ? { pi: parsePins(obj) } : {}),
  };
};
