import type { ApiFileRow } from "../api/types.js";
import {
  errorStreamOf,
  type ErrorWords,
  errorWordsFor,
} from "./error-words.js";

/** One Problem-spots group: a (stream, code) pair with its files.
 * A file carries a single `errorCode` — with two failed streams the
 * first error stream wins; the limitation is noted in the spec. */

export interface SpotGroup {
  readonly stream: string;
  readonly code: string;
  readonly words: ErrorWords;
  readonly files: readonly ApiFileRow[];
  readonly headline: string;
}

const SCOPE_ORDER: Readonly<Record<ErrorWords["scope"], number>> = {
  setup: 0,
  transient: 1,
  file: 2,
  internal: 3,
};

const streamLabel = (stream: string): string =>
  stream === "agw" ? "Anonymization gateway" : stream === "pi" ? "Pi" : stream;

const headlineOf = (
  stream: string,
  words: ErrorWords,
  files: number,
  total: number,
): string =>
  `${streamLabel(stream)} ${words.what} — ${files} of ${total} ${total === 1 ? "file" : "files"}`;

/** Group error rows by (stream, code), setup first, then by count. */
export const groupSpots = (
  files: readonly ApiFileRow[],
  totalFiles: number,
): readonly SpotGroup[] => {
  const byKey = new Map<string, ApiFileRow[]>();
  for (const row of files) {
    if (row.errorCode === undefined) {
      continue;
    }
    const key = `${errorStreamOf(row.streams, row.errorCode)}␟${row.errorCode}`;
    const bucket = byKey.get(key);
    if (bucket === undefined) {
      byKey.set(key, [row]);
    } else {
      bucket.push(row);
    }
  }
  const groups: SpotGroup[] = [];
  for (const [key, bucket] of byKey) {
    const tab = key.indexOf("␟");
    const stream = key.slice(0, tab);
    const code = key.slice(tab + 1);
    const words = errorWordsFor(code);
    groups.push({
      stream,
      code,
      words,
      files: bucket,
      headline: headlineOf(stream, words, bucket.length, totalFiles),
    });
  }
  return groups.toSorted(
    (left, right) =>
      SCOPE_ORDER[left.words.scope] - SCOPE_ORDER[right.words.scope] ||
      right.files.length - left.files.length,
  );
};
