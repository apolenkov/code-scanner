// Wire parser for the command transport (spec detector-custom): stdout is
// JSONL, one verdict per line — {kind, excerpt, line?, confidence?}.
// Same strict-schema philosophy as the pi verdict: unknown keys, wrong
// types or a non-FindingKind `kind` make the LINE invalid, not the file —
// invalid lines are counted for the custom-line-invalid diagnostic while
// valid ones still produce findings.

import type { Confidence, FindingKind } from "@codescan/core";
import { CONFIDENCES, FINDING_KINDS } from "@codescan/core";

/** One validated JSONL verdict line. `line` is a 1-based file line. */
export interface CustomWireFinding {
  readonly kind: FindingKind;
  /** Verbatim fragment expected in the file text. */
  readonly excerpt: string;
  readonly line?: number;
  readonly confidence?: Confidence;
}

export interface CustomJsonlResult {
  readonly findings: readonly CustomWireFinding[];
  /** Lines that failed JSON.parse or the strict schema — diagnostics input. */
  readonly invalidLines: number;
}

const KIND_SET: ReadonlySet<string> = new Set(FINDING_KINDS);
const CONFIDENCE_SET: ReadonlySet<string> = new Set(CONFIDENCES);
const WIRE_KEYS = new Set(["kind", "excerpt", "line", "confidence"]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isFindingKind = (value: unknown): value is FindingKind =>
  typeof value === "string" && KIND_SET.has(value);

const isOptionalLine = (value: unknown): value is number | undefined =>
  value === undefined ||
  (typeof value === "number" && Number.isInteger(value) && value >= 1);

const isOptionalConfidence = (
  value: unknown,
): value is Confidence | undefined =>
  value === undefined ||
  (typeof value === "string" && CONFIDENCE_SET.has(value));

const toWireFinding = (value: unknown): CustomWireFinding | undefined => {
  if (
    !isRecord(value) ||
    !Object.keys(value).every((key) => WIRE_KEYS.has(key))
  ) {
    return undefined;
  }
  const { kind, excerpt, line, confidence } = value;
  if (
    !isFindingKind(kind) ||
    typeof excerpt !== "string" ||
    excerpt.trim().length === 0 ||
    !isOptionalLine(line) ||
    !isOptionalConfidence(confidence)
  ) {
    return undefined;
  }
  return {
    kind,
    excerpt,
    ...(line === undefined ? {} : { line }),
    ...(confidence === undefined ? {} : { confidence }),
  };
};

const parseLine = (line: string): unknown => {
  try {
    return JSON.parse(line) as unknown;
  } catch {
    return undefined;
  }
};

/**
 * Parses command stdout into validated wire findings. Unparseable or
 * schema-broken lines are counted in `invalidLines` (never thrown — bad
 * tool output is data, and valid lines keep their findings).
 */
export const parseCustomJsonl = (stdout: string): CustomJsonlResult => {
  const lines = stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const findings = lines.flatMap((line): CustomWireFinding[] => {
    const parsed = toWireFinding(parseLine(line));
    return parsed === undefined ? [] : [parsed];
  });
  return { findings, invalidLines: lines.length - findings.length };
};
