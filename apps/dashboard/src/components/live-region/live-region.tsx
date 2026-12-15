/** The scan's only live region: routine progress throttled, urgent events
 * and external notes (like "Copied") announced at once. The first text
 * commits with the mount; a 1 s ticker flushes throttled updates. */

import { useEffect, useEffectEvent, useState } from "react";

import { formatCount } from "../../model/file-adapter/format.js";
import type { Announced } from "../../model/gate-lanes/live-announce.js";
import { nextAnnouncement } from "../../model/gate-lanes/live-announce.js";

const PERCENT_BASE = 100;
const TICK_MS = 1000;

interface UrgentArgs {
  readonly candidate: string;
  readonly urgent: boolean;
  readonly eventKey: string;
  readonly setState: React.Dispatch<React.SetStateAction<Announced>>;
}

/** Compare committed lane keys in the effect, never in a discarded render. */
const useUrgentAnnouncement = ({ candidate, urgent, eventKey, setState }: UrgentArgs): void => {
  const [previousKey, setPreviousKey] = useState(eventKey);
  const announce = useEffectEvent((signal: AbortSignal): void => {
    const changed = previousKey !== eventKey;
    if (!urgent && !changed) return;
    queueMicrotask(() => {
      if (signal.aborted) return;
      setPreviousKey(eventKey);
      setState((prev) => nextAnnouncement({ prev, candidate, now: Date.now(), urgent: true }));
    });
  });
  useEffect(
    function announceUrgentChange() {
      const controller = new AbortController();
      announce(controller.signal);
      return () => {
        controller.abort();
      };
    },
    [candidate, urgent, eventKey, setState],
  );
};

const useExternalNote = (
  external: string,
  setState: React.Dispatch<React.SetStateAction<Announced>>,
): void => {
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
    [external, setState],
  );
};

export const progressWords = (done: number, total: number): string =>
  !Number.isFinite(total) || total <= 0
    ? "scan progress unknown"
    : `${formatCount(done)} of ${formatCount(total)} files, ${String(Math.round((done / total) * PERCENT_BASE))} percent`;

export interface LiveTextInput {
  readonly candidate: string;
  readonly urgent: boolean;
  readonly external: string;
  readonly eventKey?: string;
}

export const useLiveText = ({
  candidate,
  urgent,
  external,
  eventKey = "",
}: LiveTextInput): string => {
  const [state, setState] = useState<Announced>(() => ({
    text: candidate,
    at: Date.now(),
  }));
  const flush = useEffectEvent(() => {
    setState((prev) => nextAnnouncement({ prev, candidate, now: Date.now(), urgent }));
  });
  useUrgentAnnouncement({ candidate, urgent, eventKey, setState });
  // An external note is announced once, when it changes: it is not re-checked
  // on the ticker, or a sticky "Copied" would come back after every update.
  useExternalNote(external, setState);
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
