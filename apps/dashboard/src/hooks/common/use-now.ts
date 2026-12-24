import { useEffect, useState } from "react";

const DEFAULT_NOW_INTERVAL_MS = 30_000;

// Module-level so the effect deps stay stable: an inline default would restart
// the interval on every render and freeze `now` while events keep arriving.
const wallClock = (): number => Date.now();

/** Wall clock that ticks while mounted: stall labels keep aging when the
 * progress stream goes quiet. Injectable clock for tests. */
export const useNow = (
  intervalMs = DEFAULT_NOW_INTERVAL_MS,
  nowFn: () => number = wallClock,
): number => {
  const [now, setNow] = useState(nowFn);
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(nowFn());
    }, intervalMs);
    return () => {
      clearInterval(timer);
    };
  }, [intervalMs, nowFn]);
  return now;
};
