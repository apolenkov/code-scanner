// Preflight of the classifier-gate endpoint (spec pi-classifier-gate).

import {
  GATE_URL_PARTS_MESSAGE,
  hasUserinfoQueryOrFragment,
} from "@codescan/core";

import { safeOrigin } from "./loopback-url.js";

/** The gate reads every file of the scan, so a plaintext remote endpoint
 * would ship the whole corpus in the clear. The availability of the
 * service is deliberately NOT checked: an unreachable gate costs Pi calls
 * (fail-open), it never blocks the run. */
export const gateBoundaryIssue = (url: string): string | undefined => {
  if (!URL.canParse(url)) {
    return `preflight: piGate.url is not a valid URL (${safeOrigin(url)})`;
  }
  if (hasUserinfoQueryOrFragment(url)) {
    return `preflight: piGate.url ${GATE_URL_PARTS_MESSAGE}`;
  }
  const parsed = new URL(url);
  if (parsed.protocol === "https:") return undefined;
  if (parsed.protocol !== "http:") {
    return `preflight: piGate.url must be http(s), got "${parsed.protocol}"`;
  }
  const loopback = ["127.0.0.1", "::1", "[::1]", "localhost"].includes(
    parsed.hostname,
  );
  return loopback
    ? undefined
    : `preflight: piGate.url outside loopback must use https (got ${safeOrigin(url)}) — the gate reads every scanned file`;
};
