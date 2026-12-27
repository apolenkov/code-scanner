/** Display formatting in fixed en-GB (the UI is English; the browser
 * locale must not leak localized month names into English prose). */

const CLOCK = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
});

const CLOCK_SEC = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

const DAY_TIME = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

const COUNT = new Intl.NumberFormat("en-GB");

const PERCENT_BASE = 100;

/** Short commit length shown next to history rows. */
const SHORT_COMMIT_LENGTH = 7;

const MINUTE_MS = 60_000;
const MINUTES_PER_HOUR = 60;

export const formatClock = (at: number): string => CLOCK.format(new Date(at));

export const formatClockSec = (at: number): string => CLOCK_SEC.format(new Date(at));

export const formatShortCommit = (head: string | undefined): string | null =>
  head === undefined || head === "" ? null : head.slice(0, SHORT_COMMIT_LENGTH);

export const formatDayTime = (at: number): string => DAY_TIME.format(new Date(at));

export const formatPercent = (done: number, total: number): string =>
  // NaN never compares <= 0, so a non-finite total would print "NaN%".
  !Number.isFinite(total) || total <= 0
    ? "—"
    : `${String(Math.round((done / total) * PERCENT_BASE))}%`;

/** Locale-grouped thousands. */
export const formatCount = (n: number): string => COUNT.format(n);

export const pluralize = (n: number, noun: string): string =>
  `${formatCount(n)} ${noun}${n === 1 ? "" : "s"}`;

/** Short remaining-time label: sub-minute, minutes, or hours + minutes. */
export const formatEta = (remainingMs: number): string => {
  if (!Number.isFinite(remainingMs) || remainingMs < MINUTE_MS) {
    return "ETA < 1 min";
  }
  const roundedMinutes = Math.round(remainingMs / MINUTE_MS);
  if (roundedMinutes < MINUTES_PER_HOUR) {
    return `ETA ~${String(roundedMinutes)} min`;
  }
  const hours = Math.floor(roundedMinutes / MINUTES_PER_HOUR);
  const minutes = roundedMinutes % MINUTES_PER_HOUR;
  return minutes === 0
    ? `ETA ~${String(hours)} h`
    : `ETA ~${String(hours)} h ${String(minutes)} min`;
};
