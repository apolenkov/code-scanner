// Serialisation of the non-secret request snapshot stored in
// scans.request_json (openScan and a rebased resume share it).

import type { ScanRequestSnapshot } from "./history-types.js";

export const requestJsonOf = (request: ScanRequestSnapshot): string =>
  JSON.stringify({
    v: request.v,
    streams: request.streams,
    ...(request.ossTools === undefined ? {} : { ossTools: request.ossTools }),
    ...(request.judge === undefined ? {} : { judge: request.judge }),
    ...(request.deadlineAt === undefined
      ? {}
      : { deadlineAt: request.deadlineAt }),
    ...(request.piMaxFiles === undefined
      ? {}
      : { piMaxFiles: request.piMaxFiles }),
    ...(request.piMode === undefined ? {} : { piMode: request.piMode }),
    ...(request.piTriageThreshold === undefined
      ? {}
      : { piTriageThreshold: request.piTriageThreshold }),
    ...(request.piReviewProvenance === undefined
      ? {}
      : { piReviewProvenance: request.piReviewProvenance }),
    ...(request.piGate === undefined ? {} : { piGate: request.piGate }),
    maxFileBytes: request.maxFileBytes,
    inputHashes: {
      internalDomains: request.inputHashes.internalDomains,
      roster: request.inputHashes.roster,
      customSpecs: request.inputHashes.customSpecs,
    },
    detectors: request.detectors,
  });
