import { describe, expect, it } from "vitest";

import type { GroupStreamStatus } from "./history-types.js";
import { GROUP_STREAM_STATUSES } from "./history-types.js";

/** Constrains the argument to a list covering the whole core
 * `GroupStreamStatus` union: a new core status, or a dropped list entry,
 * leaves a non-`never` remainder and fails typecheck at the call below. */
type Exhaustive<T extends readonly GroupStreamStatus[]> =
  Exclude<GroupStreamStatus, T[number]> extends never ? unknown : never;

const expectExhaustiveStatuses = <T extends readonly GroupStreamStatus[]>(
  statuses: Exhaustive<T> & T,
): void => {
  expect([...statuses].sort((a, b) => a.localeCompare(b))).toEqual(["checked", "error", "skipped"]);
};

describe("GROUP_STREAM_STATUSES", () => {
  it("lists every persisted stream status exactly once", () => {
    expectExhaustiveStatuses(GROUP_STREAM_STATUSES);
  });
});
