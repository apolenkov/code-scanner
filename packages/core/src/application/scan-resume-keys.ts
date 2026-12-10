import type { PiReviewProvenance } from "../domain/finding.js";
import type { DetectorId, OssTool } from "../domain/finding-kind.js";
import type { StoredDetectorResult } from "./detector.port.js";
import { canReusePiResult } from "./pi-result-reuse.js";
import { resumeKey, streamKeyOf } from "./scan-progress.js";
import type { GroupScan } from "./scan-types.js";

/** Streams brought to `checked` this run are the keys worth persisting.
 * Resumed streams are excluded, and Pi requires reusable provenance. */
export const newResumeKeys = (
  scan: GroupScan,
  resumed: ReadonlyMap<string, StoredDetectorResult> | undefined,
  ossTools?: readonly OssTool[],
  piProvenance?: PiReviewProvenance,
  pathDependentStreams: ReadonlySet<DetectorId> = new Set(),
): readonly string[] => {
  const keys: string[] = [];
  for (const [id, status] of scan.perStream) {
    if (
      status !== "checked" ||
      (id === "pi" && !canReusePiResult(piProvenance))
    ) {
      continue;
    }
    const pathDependent = pathDependentStreams.has(id);
    const key = resumeKey(
      scan.group,
      streamKeyOf(id, ossTools),
      pathDependent ? scan.group.paths : undefined,
    );
    if (resumed?.has(key) !== true) {
      keys.push(key);
    }
  }
  return keys;
};
