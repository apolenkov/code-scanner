// The Pi part of one stored file row: its path state and its stream status.

import { type GroupCompleted, streamStatusOf } from "@codescan/core";

import type { GroupStreamStatus, HistoryFileRow } from "../history-store.js";

/** A pending or interrupted Pi check cannot resolve an earlier error. */
export const preservesPiError = (group: GroupCompleted): boolean =>
  group.piPending === true ||
  group.interruptedStreams?.includes("pi") === true ||
  (group.stopped === true && group.scan.piReason === "pi-file-cap");

/** Pi state of this emission, else the kept state of the same bytes. */
export const piFieldsForGroup = (
  group: GroupCompleted,
  prior: HistoryFileRow | undefined,
): {
  readonly status: HistoryFileRow["piStatus"];
  readonly reason: HistoryFileRow["piReason"];
  readonly selection: HistoryFileRow["piSelectionReason"];
} => {
  const same = prior?.sha256 === group.sha256 ? prior : undefined;
  if (
    preservesPiError(group) &&
    same?.piStatus === "error" &&
    streamStatusOf(group.scan, "pi") === "skipped"
  ) {
    return { status: same.piStatus, reason: same.piReason, selection: same.piSelectionReason };
  }
  return {
    status: group.scan.piStatus ?? same?.piStatus,
    reason: group.scan.piReason ?? same?.piReason,
    selection: group.scan.piSelectionReason ?? same?.piSelectionReason,
  };
};

/** Pi's stream status when a two-phase group kept it outside perStream. Only
 * a run with Pi sets such a state; a Pi stream added later is not yet listed
 * in the scan while it writes. */
export const piStreamStatusOf = (group: GroupCompleted): GroupStreamStatus | undefined =>
  !group.scan.perStream.has("pi") &&
  group.scan.piStatus !== undefined &&
  group.scan.piReason !== "pi-disabled"
    ? streamStatusOf(group.scan, "pi")
    : undefined;
