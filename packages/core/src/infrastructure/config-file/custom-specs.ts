// Strict validation of `customDetectors` entries (spec detector-custom).
// Kept in a separate module from config-file.adapter.ts — the entry
// schema is a self-contained sub-document with its own error paths.
//
// This schema mirrors the authoritative CustomDetectorConfig parser in
// @codescan/detectors (custom/custom-config.ts) field-for-field: core
// cannot import the detectors package (the dependency direction would
// invert), so both sides validate the same contract — the CLI surfaces
// ConfigFileError("customDetectors[i].<key>") as exit 2 either way.
//
// Expression-style validators only: a bare `bad()` statement does NOT
// narrow types under the native compiler — use `return bad(...)` or
// `guard ? value : bad(...)`.

import type {
  CustomDetectorSpec,
  CustomDetectorSpecBase,
} from "../../application/safe-diagnostic/scan-config.js";
import type { FindingKind } from "../../domain/baseline/finding-kind.js";
import {
  DETECTOR_IDS,
  FINDING_KINDS,
  REMOVED_STREAM_ID,
} from "../../domain/baseline/finding-kind.js";
import { isRecord } from "../../domain/finding.js";
import { badConfig } from "./config-file.error.js";

const CONCURRENCY_MIN = 1;
const CONCURRENCY_MAX = 128;
const MAX_TIMER_MS = 2_147_483_647;

const CUSTOM_KEYS = new Set([
  "id",
  "kind",
  "command",
  "args",
  "endpoint",
  "headersEnv",
  "kindMap",
  "concurrency",
  "timeoutMs",
]);

const CUSTOM_ID_PATTERN = /^[A-Za-z0-9_-]+$/;
const ENV_NAME_PATTERN = /^[A-Za-z_]\w*$/;

/** The tool's own variables (CODESCAN_BASELINE_KEY, …) never reach a custom
 * detector; same families as the .env guard. */
const RESERVED_ENV_NAME = /^(?:CODESCAN|CODE_SCANNER)_/i;
const FIRST_PARTY_IDS: ReadonlySet<string> = new Set([...DETECTOR_IDS, REMOVED_STREAM_ID, "jev"]);

const bad = badConfig;

const isStringArray = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

const isBoundedConcurrency = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isInteger(value) &&
  value >= CONCURRENCY_MIN &&
  value <= CONCURRENCY_MAX;

const isTimeoutMs = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0 && value <= MAX_TIMER_MS;

const isHttpEndpoint = (value: unknown): value is string => {
  if (typeof value !== "string") {
    return false;
  }
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
};

const isFindingKind = (value: unknown): value is FindingKind =>
  typeof value === "string" && (FINDING_KINDS as readonly string[]).includes(value);

const checkKeys = (raw: Record<string, unknown>, prefix: string): void => {
  Object.keys(raw)
    .filter((key) => !CUSTOM_KEYS.has(key))
    .forEach((key) => bad(`${prefix}${key}`, "is not a known customDetectors field"));
};

const nullPrototypeRecord = <T>(entries: readonly (readonly [string, T])[]): Record<string, T> =>
  Object.assign(Object.create(null) as Record<string, T>, Object.fromEntries(entries));

const headerEnvEntry = (
  [header, envName]: readonly [string, unknown],
  prefix: string,
): readonly [string, string] => {
  if (header.trim() === "" || typeof envName !== "string" || !ENV_NAME_PATTERN.test(envName)) {
    return bad(
      `${prefix}headersEnv`,
      "must map a header name to an env var name (a secret value here is a leak)",
    );
  }
  if (RESERVED_ENV_NAME.test(envName)) {
    bad(`${prefix}headersEnv`, `headersEnv must not reference ${envName}`);
  }
  return [header, envName];
};

const parseHeadersEnv = (raw: unknown, prefix: string): Readonly<Record<string, string>> => {
  const obj = isRecord(raw)
    ? raw
    : bad(`${prefix}headersEnv`, "must be an object {headerName: ENV_VAR}");
  // Null prototype: assigning "__proto__" on a plain object hits the
  // prototype setter and silently drops a validated header.
  return nullPrototypeRecord(Object.entries(obj).map((entry) => headerEnvEntry(entry, prefix)));
};

const parseKindMap = (raw: unknown, prefix: string): Readonly<Record<string, FindingKind>> => {
  const obj = isRecord(raw)
    ? raw
    : bad(`${prefix}kindMap`, "must be an object {serviceType: FindingKind}");
  const entries = Object.entries(obj).map(([type, kind]): readonly [string, FindingKind] => [
    type,
    isFindingKind(kind)
      ? kind
      : bad(`${prefix}kindMap`, `maps "${type}" to a non-FindingKind value`),
  ]);
  return nullPrototypeRecord(entries);
};

const customId = (raw: Record<string, unknown>, prefix: string): string => {
  const id = raw.id;
  if (typeof id !== "string" || id.trim() === "" || !CUSTOM_ID_PATTERN.test(id)) {
    return bad(
      `${prefix}id`,
      "must be a non-empty string matching /^[A-Za-z0-9_-]+$/ (a --streams token)",
    );
  }
  if (FIRST_PARTY_IDS.has(id)) {
    return bad(`${prefix}id`, `"${id}" is reserved by a first-party stream`);
  }
  return id;
};

const absent = (raw: Record<string, unknown>, prefix: string, key: string): void => {
  if (key in raw) {
    bad(`${prefix}${key}`, `is not a field of a "${String(raw.kind)}" detector`);
  }
};

const concurrencyField = (value: unknown, prefix: string): number | undefined => {
  if (value === undefined) return undefined;
  return isBoundedConcurrency(value)
    ? value
    : bad(
        `${prefix}concurrency`,
        `must be an integer in ${String(CONCURRENCY_MIN)}..${String(CONCURRENCY_MAX)}`,
      );
};

const timeoutField = (value: unknown, prefix: string): number | undefined => {
  if (value === undefined) return undefined;
  return isTimeoutMs(value)
    ? value
    : bad(`${prefix}timeoutMs`, "must be a positive finite number of ms");
};

const sharedFields = (
  raw: Record<string, unknown>,
  prefix: string,
): Omit<CustomDetectorSpecBase, "id"> => {
  const concurrency = concurrencyField(raw.concurrency, prefix);
  const timeoutMs = timeoutField(raw.timeoutMs, prefix);
  const headersEnv =
    raw.headersEnv === undefined ? undefined : parseHeadersEnv(raw.headersEnv, prefix);
  return {
    ...(concurrency === undefined ? {} : { concurrency }),
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
    ...(headersEnv === undefined ? {} : { headersEnv }),
  };
};

const argsField = (value: unknown, prefix: string): readonly string[] => {
  if (isStringArray(value)) return value;
  if (value === undefined) return [];
  return bad(`${prefix}args`, "must be an array of strings (no shell expansion)");
};

const parseCommandEntry = (
  obj: Record<string, unknown>,
  prefix: string,
): Pick<Extract<CustomDetectorSpec, { kind: "command" }>, "command" | "args"> => {
  absent(obj, prefix, "endpoint");
  absent(obj, prefix, "kindMap");
  const cmd = obj.command;
  const command =
    typeof cmd === "string" && cmd.trim() !== ""
      ? cmd
      : bad(`${prefix}command`, "is required for a command detector");
  const args = argsField(obj.args, prefix);
  return { command, args };
};

const parseHttpEntry = (
  obj: Record<string, unknown>,
  prefix: string,
): Pick<Extract<CustomDetectorSpec, { kind: "http" }>, "endpoint" | "kindMap"> => {
  absent(obj, prefix, "command");
  absent(obj, prefix, "args");
  const endpoint = isHttpEndpoint(obj.endpoint)
    ? obj.endpoint
    : bad(`${prefix}endpoint`, "must be an http(s) URL");
  const kindMap = obj.kindMap === undefined ? {} : parseKindMap(obj.kindMap, prefix);
  return { endpoint, kindMap };
};

const parseEntry = (raw: unknown, index: number, seen: ReadonlySet<string>): CustomDetectorSpec => {
  const indexLabel = String(index);
  const prefix = `customDetectors[${indexLabel}].`;
  const obj = isRecord(raw) ? raw : bad(`customDetectors[${indexLabel}]`, "must be an object");
  checkKeys(obj, prefix);
  const id = customId(obj, prefix);
  if (seen.has(id)) {
    return bad(`${prefix}id`, `duplicates custom detector id "${id}"`);
  }
  const shared = sharedFields(obj, prefix);
  if (obj.kind === "command") {
    return {
      ...shared,
      id,
      kind: "command",
      ...parseCommandEntry(obj, prefix),
    };
  }
  if (obj.kind === "http") {
    return { ...shared, id, kind: "http", ...parseHttpEntry(obj, prefix) };
  }
  return bad(`${prefix}kind`, 'must be "command" or "http"');
};

/** Validates the `customDetectors` array: per-entry schema, unique ids,
 * no first-party id reuse. Throws ConfigFileError naming
 * `customDetectors[i].<field>` on the first violation. */
interface CustomParseState {
  readonly seen: ReadonlySet<string>;
  readonly specs: readonly CustomDetectorSpec[];
}

const parseCustomStep = (
  state: CustomParseState,
  entry: unknown,
  index: number,
): CustomParseState => {
  const spec = parseEntry(entry, index, state.seen);
  return { seen: new Set([...state.seen, spec.id]), specs: [...state.specs, spec] };
};

export const parseCustomDetectors = (raw: unknown): readonly CustomDetectorSpec[] => {
  const list = Array.isArray(raw)
    ? raw
    : bad("customDetectors", "must be an array of detector declarations");
  const initial: CustomParseState = { seen: new Set(), specs: [] };
  return list.reduce<CustomParseState>(parseCustomStep, initial).specs;
};
