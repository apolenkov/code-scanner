// Demo helper: selects the expired paths of a retention manifest — the
// caller performs the removal.

export interface CleanupEntry {
  readonly path: string;
  readonly expiresAt: number;
}

export const pickExpired = (
  entries: readonly CleanupEntry[],
  now: number,
): readonly string[] =>
  entries.filter((entry) => entry.expiresAt <= now).map((entry) => entry.path);
