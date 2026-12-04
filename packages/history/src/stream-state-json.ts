// Skipped-stream ledger (schema v10): scans.stream_state_json holds
// `{"skipped": [<stream>]}` — stream keys only, never paths, excerpts or
// free text. Unlike progress_json it survives reopenScan, so an ordinary
// resume still skips those streams until a finish-skipped clears them.

import type { SQLOutputValue } from "node:sqlite";

import { compareStrings } from "@codescan/core";

import { asString, parseJson } from "./row-codecs.js";

/** Skipped streams of a scan, in sorted order. */
export interface StreamState {
  readonly skipped: readonly string[];
}

const SAFE_STREAM_ID = /^[A-Za-z0-9_-]{1,64}$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Strict decoder for scans.stream_state_json: NULL means no skipped
 * stream. Unknown top-level keys are ignored (forward compatibility);
 * anything else throws. */
export const decodeStreamState = (
  raw: SQLOutputValue,
  ctx: string,
): StreamState | undefined => {
  if (raw === null) {
    return undefined;
  }
  const parsed: unknown = parseJson(asString(raw, ctx), ctx);
  if (!isRecord(parsed) || !Array.isArray(parsed.skipped)) {
    throw new Error(`history: ${ctx} holds invalid stream_state_json`);
  }
  const skipped = [...new Set(parsed.skipped)].sort(compareStrings);
  if (
    skipped.length !== parsed.skipped.length ||
    !skipped.every(
      (entry): entry is string =>
        typeof entry === "string" && SAFE_STREAM_ID.test(entry),
    )
  ) {
    throw new Error(`history: ${ctx} holds invalid stream_state_json`);
  }
  return { skipped };
};

/** Encodes a skipped-stream ledger for scans.stream_state_json: an empty
 * list stores NULL (absent), entries are deduped and sorted. */
export const encodeStreamState = (state: StreamState): string | null => {
  const skipped = [...new Set(state.skipped)].sort(compareStrings);
  return skipped.length === 0 ? null : JSON.stringify({ skipped });
};
