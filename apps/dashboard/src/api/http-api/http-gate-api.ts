/** Gate-control mutations (ADR 0017): skip one stream of a running scan,
 * retry one stream's tails, finish every skipped stream. Same CSRF marker
 * as the other POST mutations — composed into the transport in
 * `http-api.ts` so that file stays in lint budget. */

import { asSkipAck } from "../contract/api-gate-guards.js";
import { asStreamJob } from "../contract/api-guards.js";
import { seg } from "../contract/api-paths.js";
import type { DashboardApi } from "../contract/dashboard-api.js";
import type { PostJson } from "./http-api.js";

export const gateRoutes = (
  postJson: PostJson,
): Pick<DashboardApi, "skipStream" | "retryStream" | "finishSkipped"> => ({
  skipStream: (id, stream) =>
    postJson(`/scans/${seg(id)}/streams/${seg(stream)}/skip`, {}, asSkipAck),
  retryStream: (id, stream) =>
    postJson(`/scans/${seg(id)}/streams/${seg(stream)}/retry`, {}, asStreamJob),
  finishSkipped: (id) => postJson(`/scans/${seg(id)}/finish-skipped`, {}, asStreamJob),
});
