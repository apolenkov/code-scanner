/** File header for the inspector: path, per-tool chips, plain-word
 * error explanation and the raw stream states line. */

import { displayPath, errorSentence, piReasonLabel } from "@codescan/viewer";

import type { ApiFileRow } from "../../../api/types.js";
import { ToolChips } from "../../tree/rows/tool-chips.js";

const STREAM_GLYPHS: Readonly<Record<string, string>> = {
  checked: "✓",
  skipped: "⊘",
  error: "!",
};

const streamStateLabel = (stream: string, state: string): string =>
  `${stream} ${STREAM_GLYPHS[state] ?? state} ${state}`;

const WhatItMeans = ({ row }: { readonly row: ApiFileRow }) => {
  if (row.errorCode === undefined) {
    return null;
  }
  return (
    <p className="mt-1 text-xs text-ink">
      What it means: {errorSentence(row.errorCode)}{" "}
      <code className="font-mono text-xs text-ink-2">{row.errorCode}</code>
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
      .map(([stream, state]) => streamStateLabel(stream, state))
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
    <h3 className="font-mono text-sm text-ink">{displayPath(path)}</h3>
    {row !== undefined && (
      <RowChips row={row} selectedStreams={selectedStreams} ossTools={ossTools} />
    )}
    {row !== undefined && <WhatItMeans row={row} />}
    {row !== undefined && <p className="mt-1 font-mono text-xs text-ink-2">{streamSummary(row)}</p>}
  </div>
);
