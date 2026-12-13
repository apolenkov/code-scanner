// Endpoint origin for diagnostics about operator-configured endpoints.

/** The failure message may name only the endpoint's origin: the
 * configured URL is untrusted input and could carry a planted query —
 * it is reported bare, never verbatim (spec cli-contract-run diagnostics). */
export const safeOrigin = (url: string): string =>
  URL.canParse(url) ? new URL(url).origin : "<unparseable endpoint>";
