// Pi run-level report assembly (spec scan-orchestration-pi phase C): the
// provenance card, the coverage/provenance piData block, the read-skip
// stamping for a run without Pi, and per-detector call durations.

import type { PiReviewProvenance } from "../../domain/finding/finding.js";
import type { DetectorId } from "../../domain/finding/finding-kind.js";
import type { FileVerdict } from "../../domain/verdict/verdict.js";
import type { Detector } from "../ports/detector.port.js";
import { withPiSkip } from "../scan-group/scan-read.js";
import { buildPiReportData } from "../scan-result/scan-aggregation.js";
import type { GroupScan, PiReportData, ScanConfig } from "../scan-result/scan-types.js";

const UNKNOWN_PROVENANCE_VALUE = "unknown";

const resolvePiProvenance = (
  scans: readonly GroupScan[],
  detector: Detector | undefined,
): PiReviewProvenance | null => {
  if (detector === undefined) return null;
  return (
    scans.find((scan) => scan.piReviewProvenance !== undefined)?.piReviewProvenance ??
    detector.piReviewProvenance ?? {
      providerId: UNKNOWN_PROVENANCE_VALUE,
      modelId: UNKNOWN_PROVENANCE_VALUE,
      modelRevision: UNKNOWN_PROVENANCE_VALUE,
      routeFingerprint: UNKNOWN_PROVENANCE_VALUE,
      detectorVersion: detector.version,
      contractVersion: "pi-review-v1",
    }
  );
};

export interface PiRunDataRequest {
  readonly scans: readonly GroupScan[];
  readonly skipped: readonly FileVerdict[];
  readonly enabled: readonly Detector[];
  readonly config: ScanConfig;
}

export const buildPiRunData = (
  request: PiRunDataRequest,
): {
  readonly piData: PiReportData;
  readonly readSkipped: readonly FileVerdict[];
} => {
  const { scans, skipped, enabled, config } = request;
  const piDetector = enabled.find((detector) => detector.id === "pi");
  const piProvenance = resolvePiProvenance(scans, piDetector);
  // With Pi enabled the read phase already stamped file-excluded; a run
  // without Pi states pi-disabled in the report only.
  const readSkipped = piDetector === undefined ? withPiSkip(skipped, "pi-disabled") : skipped;
  return {
    piData: buildPiReportData({
      scans,
      excludedPaths: skipped.length,
      config,
      provenance: piProvenance,
    }),
    readSkipped,
  };
};

export const callDurationFor = (scans: readonly GroupScan[], detectorId: DetectorId): number =>
  scans.reduce((total, scan) => total + (scan.detectorCallMs?.get(detectorId) ?? 0), 0);
