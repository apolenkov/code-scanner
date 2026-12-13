// Scan baseline keys (spec cli-contract-baseline, scan baseline): a finding
// is identified by what it says and where, never by its line, so inserting
// lines above it keeps the key. The excerpt is already masked and the key is
// a one-way keyed digest, so a baseline file never carries finding text. The
// digest is injected: the secret lives in the CLI (env) and the domain bans
// node:crypto, so this module only fixes what is digested.

import type { Finding } from "./finding.js";

type KeyedFinding = Pick<Finding, "kind" | "paths" | "excerpt">;

/** Keyed digest of one message, hex (HMAC-SHA256 in the CLI). */
export type KeyDigest = (message: string) => string;

const SEPARATOR = "\0";

/** One key per path of the duplicate group: digest(kind NUL path NUL excerpt). */
export const baselineKeysOf = (
  finding: KeyedFinding,
  digest: KeyDigest,
): readonly string[] =>
  finding.paths.map((path) =>
    digest([finding.kind, path, finding.excerpt].join(SEPARATOR)),
  );

/** Unspent accepted occurrences. A class on purpose: copying the map per
 * spend would be quadratic in the findings of a run. */
class Ledger {
  private readonly left: Map<string, number>;

  constructor(accepted: ReadonlyMap<string, number>) {
    this.left = new Map(accepted);
  }

  /** Spends the keys of one group, all or nothing. */
  take(keys: readonly string[]): boolean {
    const need = new Map<string, number>();
    for (const key of keys) need.set(key, (need.get(key) ?? 0) + 1);
    if (
      need.size === 0 ||
      ![...need].every(([key, count]) => (this.left.get(key) ?? 0) >= count)
    ) {
      return false;
    }
    for (const [key, count] of need) {
      this.left.set(key, (this.left.get(key) ?? 0) - count);
    }
    return true;
  }
}

/**
 * Indices of the findings the accepted multiset covers. A group is covered
 * only when the key of every path still has an unspent accepted occurrence;
 * a covered group spends them, so one accepted finding hides one finding,
 * never every later one with the same mask.
 */
export const suppressedFindings = (
  findings: readonly KeyedFinding[],
  accepted: ReadonlyMap<string, number>,
  digest: KeyDigest,
): ReadonlySet<number> => {
  const ledger = new Ledger(accepted);
  return new Set(
    findings.flatMap((finding, index) =>
      ledger.take(baselineKeysOf(finding, digest)) ? [index] : [],
    ),
  );
};
