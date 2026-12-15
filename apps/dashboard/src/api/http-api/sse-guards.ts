import { ensure } from "../api-context/api-context-guards.js";
import { isDone, isProgress } from "../api-context/api-guards.js";
import type { DoneDto, ProgressDto } from "../types.js";

/** Guards for the live SSE channel, the only server payloads not routed
 * through a REST response guard. */

export const asProgress = (body: unknown): ProgressDto => ensure(body, isProgress, "SSE progress");

export const asDone = (body: unknown): DoneDto => ensure(body, isDone, "SSE done");
