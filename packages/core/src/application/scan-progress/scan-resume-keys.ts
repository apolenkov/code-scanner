import type { DetectorId, OssTool } from "../../domain/baseline/finding-kind.js";
import type { PiReviewProvenance } from "../../domain/finding.js";
import type { StoredDetectorResult } from "../detector.port.js";
import { canReusePiResult } from "../pi-coverage/pi-result-reuse.js";
import type { GroupScan } from "../scan-stream-control/scan-types.js";
import { resumeKey, streamKeyOf } from "./scan-progress.js";

export interface ResumeKeysRequest {
  readonly scan: GroupScan;
  readonly resumed?: ReadonlyMap<string, StoredDetectorResult> | undefined;
  readonly ossTools?: readonly OssTool[] | undefined;
  readonly piProvenance?: PiReviewProvenance | undefined;
  readonly pathDependentStreams?: ReadonlySet<DetectorId> | undefined;
}

const NO_PATH_DEPENDENT_STREAMS: ReadonlySet<DetectorId> = new Set();

/** Streams brought to `checked` this run are the keys worth persisting.
 * Resumed streams are excluded, and Pi requires reusable provenance. */
export const newResumeKeys = (request: ResumeKeysRequest): readonly string[] => {
  const {
    scan,
    resumed,
    ossTools,
    piProvenance,
    pathDependentStreams = NO_PATH_DEPENDENT_STREAMS,
  } = request;
  return [...scan.perStream]
    .filter(
      ([id, status]) => status === "checked" && (id !== "pi" || canReusePiResult(piProvenance)),
    )
    .map(([id]) =>
      resumeKey(
        scan.group,
        streamKeyOf(id, ossTools),
        pathDependentStreams.has(id) ? scan.group.paths : undefined,
      ),
    )
    .filter((key) => resumed?.has(key) !== true);
};
