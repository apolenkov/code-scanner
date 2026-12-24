// Scan-level Pi revision-pin banner shared by viewer and dashboard.
import type { PiProvenanceSummary } from "../model/report-data.js";

/** Scan-level Pi revision-pin banner shared by the portable report and the
 * dashboard. */

/** Browser-safe mirror of core `isPinnedIdentity`: the core barrel also
 * exports Node adapters and cannot enter the portable report bundle. */
const PINNED_IDENTITY = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,127}$/;
const MUTABLE_ALIASES: ReadonlySet<string> = new Set(["unknown", "latest"]);

const pinnedIdentity = (value: unknown): boolean =>
  typeof value === "string" && !MUTABLE_ALIASES.has(value) && PINNED_IDENTITY.test(value);

/** Both identities must be immutable before the banner promises reuse. */
const isPinned = (provenance: PiProvenanceSummary): boolean =>
  pinnedIdentity(provenance.modelRevision) && pinnedIdentity(provenance.routeFingerprint);

export const PiPinStatus = ({
  provenance,
}: {
  readonly provenance: PiProvenanceSummary | null | undefined;
}): React.JSX.Element | null => {
  if (provenance === null || provenance === undefined) return null;
  return isPinned(provenance) ? (
    <p aria-label="Pi pin status" className="mt-2 text-xs text-zinc-400">
      Pi revision: pinned.
    </p>
  ) : (
    <p aria-label="Pi pin status" role="status" className="mt-2 text-xs text-zinc-300">
      Pi revision: not pinned — results are not reused across runs. To pin, set{" "}
      <code>modelRevision</code> and <code>routeFingerprint</code> in the <code>pi</code> block of
      the trusted <code>code-scanner.config.json</code> (passed with <code>--config</code>).
    </p>
  );
};
