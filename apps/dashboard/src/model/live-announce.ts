/** Throttle for the single scan live region: routine progress no more
 * than once per 10 s, urgent events (terminal state, stop) immediately. */

const LIVE_THROTTLE_MS = 10_000;

export interface Announced {
  readonly text: string;
  readonly at: number;
}

/** Next live-region state: unchanged messages stay, urgent wins, routine
 * updates wait out the throttle window. */
export const nextAnnouncement = (
  prev: Announced,
  candidate: string,
  now: number,
  urgent: boolean,
): Announced =>
  candidate === prev.text ||
  (prev.text !== "" && !urgent && now - prev.at < LIVE_THROTTLE_MS)
    ? prev
    : { text: candidate, at: now };
