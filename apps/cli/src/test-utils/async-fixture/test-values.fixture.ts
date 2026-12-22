// Numbers that several test fixtures share.

/** Hex digits of a SHA-256 digest. */
export const SHA256_LENGTH = 64;

/** How long a test owner holds the run lease. */
export const LEASE_MS = 45_000;

/** Synthetic clock readings of a scan, in milliseconds. */
export const CLOCK = { started: 1000, finished: 2000, afterFinish: 3000 } as const;

/** When a stream added to a finished scan starts and ends, counted from the end of the scan. */
export const STREAM_START_DELAY_MS = 1000;
export const STREAM_FINISH_DELAY_MS = 2000;

/** Git mode of a plain file. */
export const FILE_MODE = 0o10_0644;

export const HTTP_STATUS = {
  ok: 200,
  created: 201,
  accepted: 202,
  forbidden: 403,
  conflict: 409,
  unprocessable: 422,
} as const;
