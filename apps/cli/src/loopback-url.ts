// Loopback test for operator-configured endpoints. The classifier gate
// reads every file of the scan, so plaintext is acceptable only on this
// machine (spec pi-classifier-gate: data boundary); the same helper backs
// the CLI flag check, the config preflight and the egress warning.

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set([
  "127.0.0.1",
  "::1",
  "[::1]",
  "localhost",
]);

/** True when the URL points at this machine over http or https. */
export const isLoopbackUrl = (raw: string): boolean => {
  const url = (() => {
    try {
      return new URL(raw);
    } catch {
      return undefined;
    }
  })();
  if (url === undefined) return false;
  return (
    (url.protocol === "http:" || url.protocol === "https:") &&
    LOOPBACK_HOSTS.has(url.hostname)
  );
};

/** The failure message may name only the endpoint's origin: the
 * configured URL is untrusted input and could carry a planted query —
 * it is reported bare, never verbatim (spec cli-contract diagnostics). */
export const safeOrigin = (url: string): string =>
  URL.canParse(url) ? new URL(url).origin : "<unparseable endpoint>";
