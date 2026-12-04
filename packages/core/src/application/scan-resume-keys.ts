import type { PiReviewProvenance } from "../domain/finding.js";
import type { OssTool } from "../domain/finding-kind.js";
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
): readonly string[] =>
  [...scan.perStream]
    .filter(
      ([id, status]) =>
        status === "checked" && (id !== "pi" || canReusePiResult(piProvenance)),
    )
    .map(([id]) => resumeKey(scan.group, streamKeyOf(id, ossTools)))
    .filter((key) => resumed?.has(key) !== true);
