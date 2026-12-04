// Preflight of the AGW base URL (spec detector-remote-agw, "AGW address from
// configuration"): the address has no built-in default, so a missing or
// unusable AGW_BASE_URL is a preflight issue, never a network call.

import { AGW_BASE_URL_ENV, validateAgwBaseUrl } from "@codescan/detectors";

export type AgwBaseUrlCheck =
  | { readonly ok: true; readonly healthUrl: string }
  | { readonly ok: false; readonly issue: string };

export const checkAgwBaseUrl = (raw: string | undefined): AgwBaseUrlCheck => {
  const baseUrl = validateAgwBaseUrl(raw);
  if (baseUrl !== undefined)
    return { ok: true, healthUrl: `${baseUrl}/health` };
  const issue =
    (raw ?? "").trim() === ""
      ? `preflight: stream "agw" requires ${AGW_BASE_URL_ENV} — export ${AGW_BASE_URL_ENV}=...`
      : `preflight: ${AGW_BASE_URL_ENV} must be an https URL (http only on loopback) without userinfo, query or fragment`;
  return { ok: false, issue };
};
