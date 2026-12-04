// `piGate` section of code-scanner.config.json (spec pi-classifier-gate):
// an endpoint plus its knobs. Self-contained so the parser module stays
// inside the file budget; the bearer token has no key here — it comes from
// the environment only, and a repo-local file is stripped of the whole
// section before this parser sees it.

import type { PiGateFileConfig } from "../application/scan-config.js";
import { isRecord } from "../domain/finding.js";
import {
  GATE_URL_PARTS_MESSAGE,
  hasUserinfoQueryOrFragment,
} from "../domain/gate-url.js";
import { badConfig } from "./config-file.error.js";
import { SAFE_PIN } from "./config-file-parse-pin.js";

const bad = badConfig;
const MUST_BE_OBJECT = "must be an object";
const POSITIVE_INT = "must be a positive integer";
const KEYS: ReadonlySet<string> = new Set([
  "url",
  "model",
  "threshold",
  "timeoutMs",
  "modelRevision",
  "routeFingerprint",
]);

const isPositiveInt = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value > 0;

const nonEmptyString = (
  obj: Record<string, unknown>,
  key: string,
): string | undefined => {
  const value = obj[key];
  return value === undefined
    ? undefined
    : typeof value === "string" && value.trim() !== ""
      ? value
      : bad(`piGate.${key}`, "must be a non-empty string");
};

const gateUrlOf = (obj: Record<string, unknown>): string | undefined => {
  const url = nonEmptyString(obj, "url");
  return url !== undefined && hasUserinfoQueryOrFragment(url)
    ? bad("piGate.url", GATE_URL_PARTS_MESSAGE)
    : url;
};

/** A probability: a finite number in 0..1 — the gate threshold compares it
 * directly with a classifier score. */
const thresholdOf = (obj: Record<string, unknown>): number | undefined => {
  const value = obj.threshold;
  return value === undefined
    ? undefined
    : typeof value === "number" &&
        Number.isFinite(value) &&
        value >= 0 &&
        value <= 1
      ? value
      : bad("piGate.threshold", "must be a number in 0..1");
};

const timeoutOf = (obj: Record<string, unknown>): number | undefined => {
  const value = obj.timeoutMs;
  return value === undefined
    ? undefined
    : isPositiveInt(value)
      ? value
      : bad("piGate.timeoutMs", POSITIVE_INT);
};

const withOpt = <K extends string, V>(
  key: K,
  value: V | undefined,
): Readonly<Partial<Record<K, V>>> => {
  if (value === undefined) {
    return {} as Partial<Record<K, V>>;
  }
  return { [key]: value } as Record<K, V>;
};

const checkKeys = (raw: Record<string, unknown>): void => {
  for (const key of Object.keys(raw)) {
    if (!KEYS.has(key)) {
      bad(`piGate.${key}`, "unknown key");
    }
  }
};

/** A deployment-pin field — the operator attested identity checked
 * against the served `/v1/models` card (spec pi-classifier-gate). Both
 * fields pin one deployment, so a half-pin fails to parse rather than
 * silently attesting nothing. */
const pinOf = (
  obj: Record<string, unknown>,
  key: "modelRevision" | "routeFingerprint",
): string | undefined => {
  const value = obj[key];
  return value === undefined
    ? undefined
    : typeof value === "string" && SAFE_PIN.test(value)
      ? value
      : bad(`piGate.${key}`, "must be a safe pin identifier (1..128 chars)");
};

export const parsePiGate = (raw: unknown): PiGateFileConfig => {
  const obj = isRecord(raw) ? raw : bad("piGate", MUST_BE_OBJECT);
  checkKeys(obj);
  const modelRevision = pinOf(obj, "modelRevision");
  const routeFingerprint = pinOf(obj, "routeFingerprint");
  if ((modelRevision === undefined) !== (routeFingerprint === undefined)) {
    bad(
      modelRevision === undefined
        ? "piGate.modelRevision"
        : "piGate.routeFingerprint",
      "must be set together with the other pin",
    );
  }
  return {
    ...withOpt("url", gateUrlOf(obj)),
    ...withOpt("model", nonEmptyString(obj, "model")),
    ...withOpt("threshold", thresholdOf(obj)),
    ...withOpt("timeoutMs", timeoutOf(obj)),
    ...withOpt("modelRevision", modelRevision),
    ...withOpt("routeFingerprint", routeFingerprint),
  };
};
