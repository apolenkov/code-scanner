// Pin hint below the stream picker: dashboard launches run without a
// trusted config, so Pi stays unpinned until the CLI pins it. Plain words
// first, config details behind a disclosure.

export const PinHint = ({
  streams,
}: {
  readonly streams: readonly string[];
}): React.JSX.Element | null =>
  streams.includes("pi") ? (
    <section aria-label="pin status" className="text-xs text-ink-2">
      Pi results are checked again on every run. To reuse them between runs, the Pi model must be
      pinned — ask the person who runs the scanner (details in docs).
      <details>
        <summary>How to pin</summary>
        Set <code>modelRevision</code> and <code>routeFingerprint</code> in the <code>pi</code>{" "}
        block of a trusted <code>code-scanner.config.json</code> passed to the CLI with{" "}
        <code>--config</code>.
      </details>
    </section>
  ) : null;
