import { ensure } from "./api-context-guards.js";
import {
  isArrayOf,
  isBoolean,
  isNumber,
  isRecord,
  isString,
  isStringArray,
  opt,
} from "./api-predicates.js";
import type { StreamOption, StreamOptions } from "./types.js";

/** Structural guards for `GET /streams`. A proxy, a stale bundle or a
 * broken handler can still deliver junk — the guard throws, the transport
 * wraps it into ApiError("invalid-response"). */

/** String-union guard without one function per union. */
const isOneOf =
  <T extends string>(...values: readonly T[]) =>
  (v: unknown): v is T =>
    typeof v === "string" && (values as readonly string[]).includes(v);

const isCheckState = isOneOf("ok", "unavailable", "unknown");
const isGateState = isOneOf(
  "running",
  "down",
  "off",
  "unpinned",
  "pin-mismatch",
);

/** A live verdict: `ok: false` disables the stream; `state` tells an
 * unavailable stream from an unknown (selectable with a warning) one. */
const isPreflight = (v: unknown): v is NonNullable<StreamOption["preflight"]> =>
  isRecord(v) &&
  isBoolean(v.ok) &&
  opt(v.state, isCheckState) &&
  opt(v.reason, isString) &&
  opt(v.checkedAt, isNumber);

const isToolPreflight = (
  v: unknown,
): v is NonNullable<StreamOption["toolPreflight"]> =>
  isRecord(v) && Object.values(v).every(isPreflight);

const isStreamOption = (v: unknown): v is StreamOption =>
  isRecord(v) &&
  isString(v.id) &&
  isString(v.label) &&
  v.kind === "detector" &&
  opt(v.tools, isStringArray) &&
  opt(v.preflight, isPreflight) &&
  opt(v.toolPreflight, isToolPreflight);

const isGateStatus = (v: unknown): v is NonNullable<StreamOptions["gate"]> =>
  isRecord(v) &&
  isGateState(v.state) &&
  isString(v.reason) &&
  opt(v.revision, isString);

const isStreamOptions = (v: unknown): v is StreamOptions =>
  isRecord(v) &&
  isArrayOf(v.options, isStreamOption) &&
  opt(v.gate, isGateStatus);

export const asStreamOptions = (body: unknown): StreamOptions =>
  ensure(body, isStreamOptions, "GET /streams");
