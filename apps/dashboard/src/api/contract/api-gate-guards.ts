/** Gate-lane wire guards for the stream controls.
 * Split from api-guards.ts so the route-guard file stays in lint budget. */

import type { GateDto } from "../types.js";
import { ensure } from "./api-context-guards.js";
import { isBoolean, isNumber, isRecord, isString, opt } from "./api-predicates.js";
import type { SkipAck } from "./dashboard-api.js";

/** Server-computed lane states (ADR 0017): `stalled` stays client-side,
 * read from `streamActivity`, so it never appears on the wire. */
const GATE_STATES: ReadonlySet<GateDto["state"]> = new Set<GateDto["state"]>([
  "running",
  "ok",
  "errors",
  "skipped",
  "awaiting-finish",
  "retrying",
]);

const isGateState = (value: unknown): value is GateDto["state"] =>
  isString(value) && (GATE_STATES as ReadonlySet<string>).has(value);

const isGateDto = (value: unknown): value is GateDto =>
  isRecord(value) &&
  isGateState(value.state) &&
  isNumber(value.errors) &&
  isNumber(value.pendingFiles) &&
  opt(value.activeTool, isString) &&
  opt(value.pendingTool, isString) &&
  opt(value.activeRetry, isBoolean) &&
  opt(value.attempt, isNumber) &&
  opt(value.maxAttempts, isNumber) &&
  opt(value.lastError, isString);

const isGatesMap = (value: unknown): value is Readonly<Record<string, GateDto>> =>
  isRecord(value) && Object.values(value).every(isGateDto);

/** Optional `gates` on detail and progress: absent on older servers. */
export const hasOptionalGates = (v: Record<string, unknown>): boolean =>
  v.gates === undefined || isGatesMap(v.gates);

export const asSkipAck = (body: unknown): SkipAck =>
  ensure(
    body,
    (v): v is SkipAck => isRecord(v) && isString(v.skipped),
    "POST /scans/:id/streams/:stream/skip",
  );
