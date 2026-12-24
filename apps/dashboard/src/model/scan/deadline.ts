/** Deadline helpers: the operator types "07:00" and the UI previews which
 * night that means. The server computes the authoritative ISO timestamp on
 * POST; the preview only explains the choice. */

const HHMM_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;
const MINUTES_PER_HOUR = 60;
const MINUTE_MS = 60_000;

const parseHhmm = (hhmm: string): { hours: number; minutes: number } | null => {
  const match = HHMM_PATTERN.exec(hhmm);
  if (match === null) {
    return null;
  }
  return { hours: Number(match[1]), minutes: Number(match[2]) };
};

/** Next occurrence of local time `hhmm` strictly after `now`
 * (same minute counts as past → tomorrow). Tomorrow is the next calendar day
 * at the same wall-clock time (not +24 h), so DST changes do not shift it; a
 * nonexistent time (spring gap) resolves forward and an ambiguous one (autumn
 * fold) to the earlier instant — native `Date` rules. Throws RangeError on malformed
 * input — callers validate via `deadlinePreview` first. */
export const nextDeadline = (hhmm: string, now: Date): Date => {
  const parsed = parseHhmm(hhmm);
  if (parsed === null) {
    throw new RangeError(`invalid HH:MM deadline: ${hhmm}`);
  }
  const at = (dayOffset: number): Date =>
    new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + dayOffset,
      parsed.hours,
      parsed.minutes,
    );
  const today = at(0);
  return today.getTime() > now.getTime() ? today : at(1);
};

interface DeadlinePreview {
  readonly at: Date;
  readonly label: string;
  readonly inLabel: string;
}

const durationLabel = (ms: number): string => {
  const totalMinutes = Math.round(ms / MINUTE_MS);
  const hours = Math.floor(totalMinutes / MINUTES_PER_HOUR);
  const minutes = totalMinutes % MINUTES_PER_HOUR;
  return `in ${String(hours)} h ${String(minutes)} m`;
};

const clock = (date: Date): string =>
  `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;

export const deadlinePreview = (hhmm: string, now: Date): DeadlinePreview | null => {
  if (parseHhmm(hhmm) === null) {
    return null;
  }
  const at = nextDeadline(hhmm, now);
  const sameDay = at.getDate() === now.getDate();
  return {
    at,
    // Show the resolved time: a DST gap moves a nonexistent HH:MM forward.
    label: `${sameDay ? "today" : "tomorrow"} ${clock(at)}`,
    inLabel: durationLabel(at.getTime() - now.getTime()),
  };
};
