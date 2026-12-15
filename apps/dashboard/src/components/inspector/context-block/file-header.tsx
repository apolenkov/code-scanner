/** File header for the inspector: path, per-tool chips, plain-word
 * error explanation and the raw stream states line. */

import { piReasonLabel } from "@codescan/viewer";

import type { ApiFileRow } from "../../../api/types.js";
import { errorStreamOf, errorWordsFor } from "../../../model/catalog-model/error-words.js";
import { ToolChips } from "../../tree/tool-chips/tool-chips.js";

const STREAM_GLYPHS: Readonly<Record<string, string>> = {
  checked: "✓",
  skipped: "⊘",
  error: "!",
};

const streamLabel = (stream: string, state: string): string =>
  `${stream} ${STREAM_GLYPHS[state] ?? state} ${state}`;

const STREAM_LABELS: Readonly<Record<string, string>> = {
  agw: "Anonymization gateway",
  pi: "Pi",
};

const errorStreamLabel = (stream: string): string => STREAM_LABELS[stream] ?? stream;

const WhatItMeans = ({ row }: { readonly row: ApiFileRow }) => {
  if (row.errorCode === undefined) {
    return null;
  }
  const words = errorWordsFor(row.errorCode);
  return (
    <p className="mt-1 text-xs text-ink">
      What it means: {errorStreamLabel(errorStreamOf(row.streams, row.errorCode))} {words.what} —{" "}
      {words.why}. {words.fix}{" "}
      <code className="font-mono text-[11px] text-ink-2">{row.errorCode}</code>
    </p>
  );
};

interface FileHeaderProps {
  readonly path: string;
  readonly row?: ApiFileRow;
  readonly selectedStreams?: readonly string[];
  readonly ossTools?: readonly string[];
}

const streamSummary = (row: ApiFileRow): string =>
  [
    Object.entries(row.streams)
      .map(([stream, state]) => streamLabel(stream, state))
      .join(" · ") || "no stream states",
    row.skipReason === undefined ? null : `skipped: ${row.skipReason}`,
    row.piStatus === undefined ? null : `pi ${row.piStatus}`,
    row.piReason === undefined ? null : piReasonLabel(row.piReason),
  ]
    .filter((part): part is string => part !== null)
    .join(" · ");

interface RowChipsProps {
  readonly row: ApiFileRow;
  readonly selectedStreams: readonly string[] | undefined;
  readonly ossTools: readonly string[] | undefined;
}

const RowChips = ({ row, selectedStreams, ossTools }: RowChipsProps) => (
  <div className="mt-1 flex flex-wrap items-center gap-2">
    <ToolChips
      streams={row.streams}
      {...(row.errorCode === undefined ? {} : { errorCode: row.errorCode })}
      selected={selectedStreams ?? []}
      {...(ossTools === undefined ? {} : { ossTools })}
      {...(row.tools === undefined ? {} : { tools: row.tools })}
    />
  </div>
);

export const FileHeader = ({
  path,
  row,
  selectedStreams = [],
  ossTools,
}: FileHeaderProps): React.JSX.Element => (
  <div className="border-b border-rule pb-2 wrap-anywhere">
    <h3 className="font-mono text-xs text-ink">{path}</h3>
    {row !== undefined && (
      <RowChips row={row} selectedStreams={selectedStreams} ossTools={ossTools} />
    )}
    {row !== undefined && <WhatItMeans row={row} />}
    {row !== undefined && <p className="mt-1 font-mono text-xs text-ink-2">{streamSummary(row)}</p>}
  </div>
);
