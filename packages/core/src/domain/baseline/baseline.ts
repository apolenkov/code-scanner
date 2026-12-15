// Scan baseline keys (spec cli-contract-baseline, scan baseline): a finding
// is identified by what it says and where, never by its line, so inserting
// lines above it keeps the key. The excerpt is already masked and the key is
// a one-way keyed digest, so a baseline file never carries finding text. The
// digest is injected: the secret lives in the CLI (env) and the domain bans
// node:crypto, so this module only fixes what is digested.

import type { Finding } from "../finding.js";

type KeyedFinding = Pick<Finding, "kind" | "paths" | "excerpt">;

/** Keyed digest of one message, hex (HMAC-SHA256 in the CLI). */
export type KeyDigest = (message: string) => string;

const SEPARATOR = "\0";

/** One key per path of the duplicate group: digest(kind NUL path NUL excerpt). */
export const baselineKeysOf = (finding: KeyedFinding, digest: KeyDigest): readonly string[] =>
  finding.paths.map((path) => digest([finding.kind, path, finding.excerpt].join(SEPARATOR)));

/** Unspent accepted occurrences. */
type Ledger = ReadonlyMap<string, number>;

/** Counts the occurrences of each key in one group. */
const countKeys = (keys: readonly string[]): Ledger =>
  keys.reduce<Ledger>(
    (counts, key) => new Map([...counts, [key, (counts.get(key) ?? 0) + 1]] as const),
    new Map<string, number>(),
  );

/** True when the ledger covers every needed occurrence, all or nothing. */
const canSpend = (ledger: Ledger, need: Ledger): boolean =>
  need.size > 0 && [...need].every(([key, count]) => (ledger.get(key) ?? 0) >= count);

/** Spends the keys of one group in a fresh ledger. */
const spend = (ledger: Ledger, need: Ledger): Ledger =>
  new Map([
    ...ledger,
    ...[...need].map(([key, count]): readonly [string, number] => [
      key,
      (ledger.get(key) ?? 0) - count,
    ]),
  ]);

interface SuppressionState {
  readonly ledger: Ledger;
  readonly suppressed: readonly number[];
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
  const step = (
    state: SuppressionState,
    finding: KeyedFinding,
    index: number,
  ): SuppressionState => {
    const need = countKeys(baselineKeysOf(finding, digest));
    return canSpend(state.ledger, need)
      ? { ledger: spend(state.ledger, need), suppressed: [...state.suppressed, index] }
      : state;
  };
  const final = findings.reduce(step, { ledger: accepted, suppressed: [] });
  return new Set(final.suppressed);
};
