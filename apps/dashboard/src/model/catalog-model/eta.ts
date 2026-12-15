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

interface SampleSpan {
  readonly first: EtaSample;
  readonly last: EtaSample;
}

const sampleSpan = (samples: readonly EtaSample[]): SampleSpan | null => {
  const first = samples.at(0);
  const last = samples.at(-1);
  if (samples.length < 2 || first === undefined || last === undefined) {
    return null;
  }
  return { first, last };
};

const etaBlocked = (
  samples: readonly EtaSample[],
  total: number | null | undefined,
  now?: number,
): boolean =>
  total === null ||
  total === undefined ||
  !Number.isFinite(total) ||
  total <= 0 ||
  (now !== undefined && (samples.at(-1)?.at ?? 0) < now - ETA_WINDOW_MS);

const speedOf = (span: SampleSpan): number | null => {
  const elapsed = span.last.at - span.first.at;
  const gain = span.last.done - span.first.done;
  if (!Number.isFinite(elapsed) || elapsed <= 0 || !Number.isFinite(gain) || gain <= 0) {
    return null;
  }
  return gain / elapsed;
};

/** Remaining milliseconds, or null when no estimate is possible. */
export const estimateEta = (
  samples: readonly EtaSample[],
  total: number | null | undefined,
  now?: number,
): number | null => {
  if (etaBlocked(samples, total, now) || total === null || total === undefined) {
    return null;
  }
  const span = sampleSpan(samples);
  if (span === null || span.last.done >= total) {
    return null;
  }
  const speed = speedOf(span);
  if (speed === null) {
    return null;
  }
  const remaining = total - span.last.done;
  return remaining > 0 ? remaining / speed : null;
};
