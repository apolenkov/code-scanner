/** Queued-scan card and cancel Undo bar for the new-scan view. The card
 * stays on the form while the ticket waits for the run slot; the Undo bar
 * offers 8 seconds to re-post a cancelled request. */

export const QueuedCard = ({
  position,
  onCancel,
}: {
  readonly position: number;
  readonly onCancel: () => void;
}): React.JSX.Element => (
  <div aria-live="polite" className="space-y-2 py-4">
    <p className="text-sm text-ink">Queued · position {position}</p>
    <p className="text-xs text-ink-2">
      Another scan is running. This scan starts automatically when the run slot frees.
    </p>
    <button
      type="button"
      onClick={onCancel}
      className="min-h-8 rounded-[2px] border border-control px-2 py-1 text-xs text-ink hover:bg-bg"
    >
      Cancel
    </button>
  </div>
);

export const UndoBar = ({ onUndo }: { readonly onUndo: () => void }): React.JSX.Element => (
  <p className="py-2 text-xs text-ink-2">
    Queued scan cancelled ·{" "}
    <button type="button" onClick={onUndo} className="underline underline-offset-2">
      Undo
    </button>
  </p>
);
