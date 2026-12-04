import type { PiReviewProvenance } from "../domain/finding.js";

const PINNED_IDENTITY = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,127}$/;

/** Mutable aliases are never pinned identities: `unknown` marks
 * unattested provenance (spec detector-pi-agent) and `latest`/
 * `kev-latest` are floating-tag conventions (spec cli-contract). */
const MUTABLE_ALIASES: ReadonlySet<string> = new Set([
  "unknown",
  "latest",
  "kev-latest",
]);

export const isPinnedIdentity = (value: unknown): boolean =>
  typeof value === "string" &&
  !MUTABLE_ALIASES.has(value) &&
  PINNED_IDENTITY.test(value);

/** Cross-run Pi results are reusable only when both the immutable model
 * revision and its route identity are known. A mutable alias (or an
 * unattested route) can change the answer behind an identical request
 * fingerprint, so this run may use its result but never cache or resume
 * it. */
export const canReusePiResult = (
  provenance: PiReviewProvenance | undefined,
): boolean =>
  provenance !== undefined &&
  isPinnedIdentity(provenance.modelRevision) &&
  isPinnedIdentity(provenance.routeFingerprint);
