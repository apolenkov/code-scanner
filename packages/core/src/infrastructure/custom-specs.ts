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
} from "../application/scan-config.js";
import { isRecord } from "../domain/finding.js";
import type { FindingKind } from "../domain/finding-kind.js";
import {
  DETECTOR_IDS,
  FINDING_KINDS,
  REMOVED_STREAM_ID,
} from "../domain/finding-kind.js";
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
const FIRST_PARTY_IDS: ReadonlySet<string> = new Set([
  ...DETECTOR_IDS,
  REMOVED_STREAM_ID,
  "jev",
]);

const bad = badConfig;

const isStringArray = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

const isBoundedConcurrency = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isInteger(value) &&
  value >= CONCURRENCY_MIN &&
  value <= CONCURRENCY_MAX;

const isTimeoutMs = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value > 0 &&
  value <= MAX_TIMER_MS;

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
  typeof value === "string" &&
  (FINDING_KINDS as readonly string[]).includes(value);

const checkKeys = (raw: Record<string, unknown>, prefix: string): void => {
  for (const key of Object.keys(raw)) {
    if (!CUSTOM_KEYS.has(key)) {
      bad(`${prefix}${key}`, "is not a known customDetectors field");
    }
  }
};

const parseHeadersEnv = (
  raw: unknown,
  prefix: string,
): Readonly<Record<string, string>> => {
  const obj = isRecord(raw)
    ? raw
    : bad(`${prefix}headersEnv`, "must be an object {headerName: ENV_VAR}");
  // Null prototype: `out["__proto__"] = value` on a plain literal hits the
  // prototype setter and silently drops a validated header.
  const out = Object.create(null) as Record<string, string>;
  for (const [header, envName] of Object.entries(obj)) {
    const name =
      header.trim() !== "" &&
      typeof envName === "string" &&
      ENV_NAME_PATTERN.test(envName)
        ? envName
        : bad(
            `${prefix}headersEnv`,
            "must map a header name to an env var name (a secret value here is a leak)",
          );
    if (RESERVED_ENV_NAME.test(name)) {
      bad(`${prefix}headersEnv`, `headersEnv must not reference ${name}`);
    }
    out[header] = name;
  }
  return out;
};

const parseKindMap = (
  raw: unknown,
  prefix: string,
): Readonly<Record<string, FindingKind>> => {
  const obj = isRecord(raw)
    ? raw
    : bad(`${prefix}kindMap`, "must be an object {serviceType: FindingKind}");
  const out = Object.create(null) as Record<string, FindingKind>;
  for (const [type, kind] of Object.entries(obj)) {
    out[type] = isFindingKind(kind)
      ? kind
      : bad(`${prefix}kindMap`, `maps "${type}" to a non-FindingKind value`);
  }
  return out;
};

const customId = (raw: Record<string, unknown>, prefix: string): string => {
  const id = raw.id;
  if (
    typeof id !== "string" ||
    id.trim() === "" ||
    !CUSTOM_ID_PATTERN.test(id)
  ) {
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

const absent = (
  raw: Record<string, unknown>,
  prefix: string,
  key: string,
): void => {
  if (key in raw) {
    bad(
      `${prefix}${key}`,
      `is not a field of a "${String(raw.kind)}" detector`,
    );
  }
};

const sharedFields = (
  raw: Record<string, unknown>,
  prefix: string,
): Omit<CustomDetectorSpecBase, "id"> => {
  const c = raw.concurrency;
  const concurrency =
    c === undefined
      ? undefined
      : isBoundedConcurrency(c)
        ? c
        : bad(
            `${prefix}concurrency`,
            `must be an integer in ${CONCURRENCY_MIN}..${CONCURRENCY_MAX}`,
          );
  const t = raw.timeoutMs;
  const timeoutMs =
    t === undefined
      ? undefined
      : isTimeoutMs(t)
        ? t
        : bad(`${prefix}timeoutMs`, "must be a positive finite number of ms");
  const headersEnv =
    raw.headersEnv === undefined
      ? undefined
      : parseHeadersEnv(raw.headersEnv, prefix);
  return {
    ...(concurrency === undefined ? {} : { concurrency }),
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
    ...(headersEnv === undefined ? {} : { headersEnv }),
  };
};

const parseCommandEntry = (
  obj: Record<string, unknown>,
  prefix: string,
): Pick<
  Extract<CustomDetectorSpec, { kind: "command" }>,
  "command" | "args"
> => {
  absent(obj, prefix, "endpoint");
  absent(obj, prefix, "kindMap");
  const cmd = obj.command;
  const command =
    typeof cmd === "string" && cmd.trim() !== ""
      ? cmd
      : bad(`${prefix}command`, "is required for a command detector");
  const a = obj.args;
  const args = isStringArray(a)
    ? a
    : a === undefined
      ? []
      : bad(
          `${prefix}args`,
          "must be an array of strings (no shell expansion)",
        );
  return { command, args };
};

const parseHttpEntry = (
  obj: Record<string, unknown>,
  prefix: string,
): Pick<
  Extract<CustomDetectorSpec, { kind: "http" }>,
  "endpoint" | "kindMap"
> => {
  absent(obj, prefix, "command");
  absent(obj, prefix, "args");
  const endpoint = isHttpEndpoint(obj.endpoint)
    ? obj.endpoint
    : bad(`${prefix}endpoint`, "must be an http(s) URL");
  const kindMap =
    obj.kindMap === undefined ? {} : parseKindMap(obj.kindMap, prefix);
  return { endpoint, kindMap };
};

const parseEntry = (
  raw: unknown,
  index: number,
  seen: ReadonlySet<string>,
): CustomDetectorSpec => {
  const prefix = `customDetectors[${index}].`;
  const obj = isRecord(raw)
    ? raw
    : bad(`customDetectors[${index}]`, "must be an object");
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
export const parseCustomDetectors = (
  raw: unknown,
): readonly CustomDetectorSpec[] => {
  const list = Array.isArray(raw)
    ? raw
    : bad("customDetectors", "must be an array of detector declarations");
  const seen = new Set<string>();
  return list.map((entry, index) => {
    const spec = parseEntry(entry, index, seen);
    seen.add(spec.id);
    return spec;
  });
};
