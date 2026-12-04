import { useState } from "react";

import type { ApiScanDetail } from "../api/types.js";

/** Tails belong to a job, not to the age of its saved terminal scan. */
export const useJobBaseline = (
  scan: ApiScanDetail,
  pendingJobId: number | undefined,
  now: number,
): number | undefined => {
  const run = scan.runs.findLast(
    (entry) =>
      entry.status === "running" &&
      (pendingJobId === undefined || entry.runId === pendingJobId),
  );
  const active = scan.activeJob !== null || pendingJobId !== undefined;
  const key = active
    ? `${scan.id}:${pendingJobId ?? run?.runId ?? "observed"}`
    : null;
  const [observed, setObserved] = useState({ key, at: now });
  if (observed.key !== key) {
    setObserved({ key, at: now });
  }
  if (!active || scan.status === "running") {
    return undefined;
  }
  return run?.startedAt ?? (observed.key === key ? observed.at : now);
};
