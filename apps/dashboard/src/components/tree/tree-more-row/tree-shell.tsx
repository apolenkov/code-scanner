/** Shared section shell for the file-tree pane states. */

export const PaneShell = ({
  children,
}: {
  readonly children: React.ReactNode;
}): React.JSX.Element => (
  <section aria-label="Files" id="file-tree" className="border-b border-rule py-3">
    <h2 className="text-[15px] text-ink">Files</h2>
    {children}
  </section>
);

export const PaneError = ({
  error,
  onRetry,
}: {
  readonly error: Error;
  readonly onRetry: (() => void) | undefined;
}): React.JSX.Element => (
  <>
    <p role="alert" className="py-3 text-xs text-accent">
      {error.message}
    </p>
    {onRetry !== undefined && (
      <button
        type="button"
        onClick={onRetry}
        className="rounded-[2px] border border-control px-2 py-1 text-xs text-ink"
      >
        Retry loading
      </button>
    )}
  </>
);
