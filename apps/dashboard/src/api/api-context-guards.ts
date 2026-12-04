/** Finding-context wire guards plus the shared `ensure` helper.
 * Split from api-guards.ts so the route-guard file stays in lint budget. */

import { isBoolean, isRecord, isString } from "./api-predicates.js";
import type { ContextLine, ContextResponse } from "./types.js";

/** A context line number: 1-based, like finding spans. */
const isContextLineNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 1;

/** Server cap: a context line carries at most 400 code points. */
const MAX_CONTEXT_LINE_POINTS = 400;

const isContextLine = (v: unknown): v is ContextLine =>
  isRecord(v) &&
  isContextLineNumber(v.n) &&
  isString(v.text) &&
  Array.from(v.text).length <= MAX_CONTEXT_LINE_POINTS &&
  isBoolean(v.truncated);

const isContextHit = (v: unknown): v is ContextResponse["hit"] => {
  if (!isRecord(v)) {
    return false;
  }
  const { start, end } = v;
  return isContextLineNumber(start) && isContextLineNumber(end) && end >= start;
};

const isFileSha = (v: unknown): v is string =>
  isString(v) && /^[0-9a-f]{64}$/.test(v);

const isContextResponse = (v: unknown): v is ContextResponse =>
  isRecord(v) &&
  isContextHit(v.hit) &&
  isContextLineNumber(v.hitLine) &&
  isFileSha(v.fileSha) &&
  Array.isArray(v.lines) &&
  v.lines.length > 0 &&
  v.lines.every(isContextLine);

export const ensure = <T>(
  body: unknown,
  is: (v: unknown) => v is T,
  route: string,
): T => {
  if (!is(body)) {
    throw new TypeError(`${route}: unexpected response payload`);
  }
  return body;
};

export const asContext = (body: unknown): ContextResponse =>
  ensure(body, isContextResponse, "GET /scans/:id/context");
