import type { ApiFileRow } from "../../api/types.js";
import { errorStreamOf, type ErrorWords, errorWordsFor } from "../catalog-model/error-words.js";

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

const STREAM_LABELS: Readonly<Record<string, string>> = {
  agw: "Anonymization gateway",
  pi: "Pi",
};

const streamLabel = (stream: string): string => STREAM_LABELS[stream] ?? stream;

interface HeadlineArgs {
  readonly stream: string;
  readonly words: ErrorWords;
  readonly files: number;
  readonly total: number;
}

const headlineOf = ({ stream, words, files, total }: HeadlineArgs): string =>
  `${streamLabel(stream)} ${words.what} — ${String(files)} of ${String(total)} ${total === 1 ? "file" : "files"}`;

interface CodedRow {
  readonly row: ApiFileRow;
  readonly code: string;
}

const codedRows = (files: readonly ApiFileRow[]): CodedRow[] =>
  files.flatMap((row) => (row.errorCode === undefined ? [] : [{ row, code: row.errorCode }]));

const keyOf = (entry: CodedRow): string =>
  `${errorStreamOf(entry.row.streams, entry.code)}␟${entry.code}`;

const groupFrom = (key: string, entries: readonly CodedRow[], totalFiles: number): SpotGroup => {
  const tab = key.indexOf("␟");
  const stream = key.slice(0, tab);
  const code = key.slice(tab + 1);
  const words = errorWordsFor(code);
  const rows = entries.map((entry) => entry.row);
  return {
    stream,
    code,
    words,
    files: rows,
    headline: headlineOf({ stream, words, files: rows.length, total: totalFiles }),
  };
};

const scopeDelta = (left: SpotGroup, right: SpotGroup): number =>
  SCOPE_ORDER[left.words.scope] - SCOPE_ORDER[right.words.scope] ||
  right.files.length - left.files.length;

/** Group error rows by (stream, code), setup first, then by count. */
export const groupSpots = (
  files: readonly ApiFileRow[],
  totalFiles: number,
): readonly SpotGroup[] =>
  Array.from(Map.groupBy(codedRows(files), keyOf), ([key, entries]) =>
    groupFrom(key, entries, totalFiles),
  ).toSorted(scopeDelta);
