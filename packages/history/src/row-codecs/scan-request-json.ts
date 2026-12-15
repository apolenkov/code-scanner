// Serialisation of the non-secret request snapshot stored in
// scans.request_json (openScan and a rebased resume share it).

import type { ScanRequestSnapshot } from "../history-types/history-types.js";

const definedFields = (
  entries: readonly (readonly [string, unknown])[],
): Readonly<Record<string, unknown>> =>
  Object.fromEntries(entries.filter(([, value]) => value !== undefined));

export const requestJsonOf = (request: ScanRequestSnapshot): string =>
  JSON.stringify({
    v: request.v,
    streams: request.streams,
    ...definedFields([
      ["ossTools", request.ossTools],
      ["judge", request.judge],
      ["deadlineAt", request.deadlineAt],
      ["piMaxFiles", request.piMaxFiles],
      ["piMode", request.piMode],
      ["piTriageThreshold", request.piTriageThreshold],
      ["piReviewProvenance", request.piReviewProvenance],
    ]),
    maxFileBytes: request.maxFileBytes,
    inputHashes: {
      internalDomains: request.inputHashes.internalDomains,
      roster: request.inputHashes.roster,
      customSpecs: request.inputHashes.customSpecs,
    },
    detectors: request.detectors,
  });
