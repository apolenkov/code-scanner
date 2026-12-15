/** Severity summary plus the single Stop entry point, one row.
 * Split from running-panel-body.tsx for the lint function budget. */

import type { ApiScanDetail } from "../../api/types.js";
import { StopControl } from "../scan-facts/stop-control.js";
import { RunSummary } from "./run-summary.js";

export const SummaryRow = ({
  counts,
  perStream,
  done,
  total,
  stopping,
  stopError,
  onStop,
}: {
  readonly counts: ApiScanDetail["counts"];
  readonly perStream: ApiScanDetail["coverage"];
  readonly done: number;
  readonly total: number;
  readonly stopping: boolean;
  readonly stopError: Error | undefined;
  readonly onStop: () => void;
}): React.JSX.Element => (
  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
    <RunSummary counts={counts} perStream={perStream} done={done} total={total} />
    <StopControl stopping={stopping} stopError={stopError} onStop={onStop} />
  </div>
);
