/** ETA estimate from the recent progress window (~60 s, capped samples). */

/** One progress measurement: wall time and files done. */
export interface EtaSample {
  readonly at: number;
  readonly done: number;
}

/** Window length for the speed estimate. */
const ETA_WINDOW_MS = 60_000;

/** Cap for stored measurements. */
const ETA_MAX_SAMPLES = 30;

/** Append a sample, dropping measurements outside the window and the cap. */
export const pushEtaSample = (
  samples: readonly EtaSample[],
  sample: EtaSample,
): readonly EtaSample[] => {
  const next = [...samples, sample];
  const cutoff = sample.at - ETA_WINDOW_MS;
  const windowed = next.filter((entry) => entry.at >= cutoff);
  return windowed.slice(-ETA_MAX_SAMPLES);
};

/** Remaining milliseconds, or null when no estimate is possible. */
export const estimateEta = (
  samples: readonly EtaSample[],
  total: number | null | undefined,
  now?: number,
): number | null => {
  if (total === null || total === undefined) {
    return null;
  }
  // Wall-clock expiry: a silent scan must not keep a stale estimate alive.
  if (now !== undefined && (samples.at(-1)?.at ?? 0) < now - ETA_WINDOW_MS) {
    return null;
  }
  if (!Number.isFinite(total) || total <= 0) {
    return null;
  }
  if (samples.length < 2) {
    return null;
  }
  const first = samples[0];
  const last = samples[samples.length - 1];
  if (first === undefined || last === undefined) {
    return null;
  }
  if (last.done >= total) {
    return null;
  }
  const elapsed = last.at - first.at;
  const gain = last.done - first.done;
  if (!Number.isFinite(elapsed) || elapsed <= 0) {
    return null;
  }
  if (!Number.isFinite(gain) || gain <= 0) {
    return null;
  }
  const remaining = total - last.done;
  if (remaining <= 0) {
    return null;
  }
  return remaining / (gain / elapsed);
};
