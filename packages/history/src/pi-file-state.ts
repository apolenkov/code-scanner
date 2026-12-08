// The Pi part of one stored file row: its path state and its stream status.

import { type GroupCompleted, streamStatusOf } from "@codescan/core";

import type {
  GroupStreamStatus,
  HistoryFileRow,
  ScanRecord,
} from "./history-store.js";

/** Pi state of this emission, else the kept state of the same bytes. */
export const piFieldsForGroup = (
  group: GroupCompleted,
  prior: HistoryFileRow | undefined,
) => {
  const same = prior?.sha256 === group.sha256 ? prior : undefined;
  return {
    status: group.scan.piStatus ?? same?.piStatus,
    reason: group.scan.piReason ?? same?.piReason,
    selection: group.scan.piSelectionReason ?? same?.piSelectionReason,
  };
};

/** Pi's stream status when a two-phase group kept it outside perStream. */
export const piStreamStatusOf = (
  scan: ScanRecord,
  group: GroupCompleted,
): GroupStreamStatus | undefined =>
  scan.streams.includes("pi") &&
  !group.scan.perStream.has("pi") &&
  group.scan.piStatus !== undefined &&
  group.scan.piReason !== "pi-disabled"
    ? streamStatusOf(group.scan, "pi")
    : undefined;
