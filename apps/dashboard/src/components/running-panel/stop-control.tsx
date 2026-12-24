/** The single Stop entry point: two inline steps, focus lands on
 * Keep running so an accidental Enter never stops the scan. */

import { useEffect, useRef, useState } from "react";

interface ConfirmPairProps {
  readonly onConfirm: () => void;
  readonly onKeep: () => void;
  readonly keepRef: React.RefObject<HTMLButtonElement | null>;
}

const ConfirmPair = ({ onConfirm, onKeep, keepRef }: ConfirmPairProps) => (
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

interface StopButtonsProps {
  readonly confirming: boolean;
  readonly onAsk: () => void;
  readonly onConfirm: () => void;
  readonly onKeep: () => void;
  readonly keepRef: React.RefObject<HTMLButtonElement | null>;
}

const StopButtons = ({ confirming, onAsk, onConfirm, onKeep, keepRef }: StopButtonsProps) =>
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

interface StopControlProps {
  readonly stopping: boolean;
  readonly stopError: Error | undefined;
  readonly onStop: () => void;
}

const StoppingLabel = () => (
  <span aria-busy="true" className="min-h-8 py-1 text-xs text-ink-2">
    Stopping…
  </span>
);

const StopFailure = ({ error }: { readonly error: Error | undefined }) =>
  error === undefined ? null : (
    <span role="alert" className="text-xs text-accent">
      Stop failed: {error.message}
    </span>
  );

export const StopControl = (props: StopControlProps): React.JSX.Element => {
  const { stopping, stopError, onStop } = props;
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
        <StoppingLabel />
      ) : (
        <StopButtons
          confirming={confirming}
          onAsk={() => {
            setConfirming(true);
          }}
          onConfirm={onStop}
          onKeep={() => {
            setConfirming(false);
          }}
          keepRef={keepRef}
        />
      )}
      <StopFailure error={stopError} />
    </span>
  );
};
