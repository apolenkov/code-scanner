/** The single Stop entry point: two inline steps, focus lands on
 * Keep running so an accidental Enter never stops the scan. */

import { useEffect, useRef, useState } from "react";

const ConfirmPair = ({
  onConfirm,
  onKeep,
  keepRef,
}: {
  readonly onConfirm: () => void;
  readonly onKeep: () => void;
  readonly keepRef: React.RefObject<HTMLButtonElement | null>;
}) => (
  <span className="inline-flex items-center gap-2 text-xs">
    <span className="text-ink">Stop scan?</span>
    <button
      type="button"
      onClick={onConfirm}
      className="min-h-8 rounded-[2px] border border-accent px-2 py-1 text-xs text-accent hover:bg-surface"
    >
      Stop
    </button>
    <button
      ref={keepRef}
      type="button"
      onClick={onKeep}
      className="min-h-8 rounded-[2px] border border-control px-2 py-1 text-xs text-ink hover:bg-surface"
    >
      Keep running
    </button>
  </span>
);

const StopButtons = ({
  confirming,
  onAsk,
  onConfirm,
  onKeep,
  keepRef,
}: {
  readonly confirming: boolean;
  readonly onAsk: () => void;
  readonly onConfirm: () => void;
  readonly onKeep: () => void;
  readonly keepRef: React.RefObject<HTMLButtonElement | null>;
}) =>
  confirming ? (
    <ConfirmPair onConfirm={onConfirm} onKeep={onKeep} keepRef={keepRef} />
  ) : (
    <button
      type="button"
      onClick={onAsk}
      className="min-h-8 rounded-[2px] border border-accent px-2 py-1 text-xs text-accent hover:bg-surface"
    >
      Stop scan
    </button>
  );

export const StopControl = ({
  stopping,
  stopError,
  onStop,
}: {
  readonly stopping: boolean;
  readonly stopError: Error | undefined;
  readonly onStop: () => void;
}) => {
  const [confirming, setConfirming] = useState(false);
  const keepRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (confirming) {
      keepRef.current?.focus();
    }
  }, [confirming]);
  return (
    <span className="ml-auto inline-flex flex-col items-end gap-1">
      {stopping ? (
        <span aria-busy="true" className="min-h-8 py-1 text-xs text-ink-2">
          Stopping…
        </span>
      ) : (
        <StopButtons
          confirming={confirming}
          onAsk={() => setConfirming(true)}
          onConfirm={onStop}
          onKeep={() => setConfirming(false)}
          keepRef={keepRef}
        />
      )}
      {stopError !== undefined && (
        <span role="alert" className="text-xs text-accent">
          Stop failed: {stopError.message}
        </span>
      )}
    </span>
  );
};
