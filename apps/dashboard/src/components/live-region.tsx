/** The scan's only live region: routine progress throttled, urgent events
 * and external notes (like "Copied") announced at once. The first text
 * commits with the mount; a 1 s ticker flushes throttled updates. */

import { useEffect, useEffectEvent, useRef, useState } from "react";

import { formatCount } from "../model/format.js";
import type { Announced } from "../model/live-announce.js";
import { nextAnnouncement } from "../model/live-announce.js";

const PERCENT_BASE = 100;
const TICK_MS = 1000;

/** Compare committed lane keys in the effect, never in a discarded render. */
const useUrgentAnnouncement = (
  candidate: string,
  urgent: boolean,
  eventKey: string,
  setState: React.Dispatch<React.SetStateAction<Announced>>,
): void => {
  const previousKey = useRef(eventKey);
  useEffect(
    function announceUrgentChange() {
      const changed = previousKey.current !== eventKey;
      if (!urgent && !changed) return;
      const controller = new AbortController();
      queueMicrotask(() => {
        if (controller.signal.aborted) return;
        previousKey.current = eventKey;
        setState((prev) => nextAnnouncement(prev, candidate, Date.now(), true));
      });
      return () => {
        controller.abort();
      };
    },
    [candidate, urgent, eventKey, setState],
  );
};

export const progressWords = (done: number, total: number): string =>
  !Number.isFinite(total) || total <= 0
    ? "scan progress unknown"
    : `${formatCount(done)} of ${formatCount(total)} files, ${Math.round((done / total) * PERCENT_BASE)} percent`;

export const useLiveText = (
  candidate: string,
  urgent: boolean,
  external: string,
  eventKey = "",
): string => {
  const [state, setState] = useState<Announced>(() => ({
    text: candidate,
    at: Date.now(),
  }));
  const flush = useEffectEvent(() => {
    setState((prev) => nextAnnouncement(prev, candidate, Date.now(), urgent));
  });
  useUrgentAnnouncement(candidate, urgent, eventKey, setState);
  // An external note is announced once, when it changes: it is not re-checked
  // on the ticker, or a sticky "Copied" would come back after every update.
  useEffect(
    function announceExternalNote() {
      if (external === "") {
        return;
      }
      // A zero-delay timer, not a synchronous setState in the effect body.
      const timer = setTimeout(() => {
        setState({ text: external, at: Date.now() });
      }, 0);
      return () => {
        clearTimeout(timer);
      };
    },
    [external],
  );
  useEffect(function tickProgressAnnouncement() {
    const timer = setInterval(() => {
      flush();
    }, TICK_MS);
    return () => {
      clearInterval(timer);
    };
  }, []);
  return state.text;
};
