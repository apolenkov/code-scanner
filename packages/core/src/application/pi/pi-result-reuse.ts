import type { PiReviewProvenance } from "../../domain/finding/finding.js";
import { type PiFileConfig, piPinsOf } from "./pi-provider.js";

const PINNED_IDENTITY = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,127}$/;

/** Mutable aliases are never pinned identities: `unknown` marks
 * unattested provenance (spec detector-pi-agent-limits) and `latest` is a
 * floating-tag convention (spec cli-contract). */
const MUTABLE_ALIASES: ReadonlySet<string> = new Set(["unknown", "latest"]);

export const isMutableAlias = (value: string): boolean => MUTABLE_ALIASES.has(value);

export const isPinnedIdentity = (value: unknown): boolean =>
  typeof value === "string" && !MUTABLE_ALIASES.has(value) && PINNED_IDENTITY.test(value);

/** Do the declared pins of a `pi` section really pin the deployment? */
export const hasPinnedIdentities = (pi: PiFileConfig | undefined): boolean => {
  const pins = piPinsOf(pi);
  return isPinnedIdentity(pins?.modelRevision) && isPinnedIdentity(pins?.routeFingerprint);
};

/** Cross-run Pi results are reusable only when both the immutable model
 * revision and its route identity are known. A mutable alias (or an
 * unattested route) can change the answer behind an identical request
 * fingerprint, so this run may use its result but never cache or resume
 * it. */
export const canReusePiResult = (provenance: PiReviewProvenance | undefined): boolean =>
  provenance !== undefined &&
  isPinnedIdentity(provenance.modelRevision) &&
  isPinnedIdentity(provenance.routeFingerprint);
