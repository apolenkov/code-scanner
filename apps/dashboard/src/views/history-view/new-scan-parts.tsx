/** Small presentational parts of the new-scan form: header, drift and
 * reveal notices and the submit button. The live stream picker lives in
 * `new-scan-stream-picker.js`. */

export const FormHeader = ({
  resuming,
  onCancel,
}: {
  readonly resuming: boolean;
  readonly onCancel: () => void;
}): React.JSX.Element => (
  <div className="flex items-baseline gap-4 border-b border-rule pb-2">
    <h1 className="text-[15px] text-ink">{resuming ? "Resume scan" : "New scan"}</h1>
    <button
      type="button"
      className="ml-auto inline-flex min-h-6 items-center px-1 text-xs text-ink-2 underline underline-offset-2"
      onClick={onCancel}
    >
      Cancel
    </button>
  </div>
);

export const ResumeDriftNotice = ({
  checked,
  onChange,
}: {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}): React.JSX.Element => (
  <label className="flex items-start gap-2 text-xs text-ink-2">
    <input
      type="checkbox"
      aria-label="Confirm changed repository before resume"
      checked={checked}
      onChange={(event) => {
        onChange(event.target.checked);
      }}
    />
    <span>
      Repository changed since this scan. Resume uses the saved file list and current content;
      earlier findings from changed files are excluded. Confirm to continue.
    </span>
  </label>
);

export const RevealOption = ({
  checked,
  onChange,
}: {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}): React.JSX.Element => (
  <label className="flex items-start gap-2 text-xs text-ink-2">
    <input
      type="checkbox"
      checked={checked}
      onChange={(event) => {
        onChange(event.target.checked);
      }}
    />
    <span>
      Reveal excerpts for this scan
      <span className="mt-0.5 block text-xs">
        Findings stay metadata-only in the history catalog.
      </span>
    </span>
  </label>
);

export const SubmitButton = ({
  busy,
  blocked,
}: {
  readonly busy: boolean;
  readonly blocked: boolean;
}): React.JSX.Element => (
  <button
    type="submit"
    disabled={blocked}
    className="rounded-[2px] border border-accent px-3 py-1.5 text-xs text-accent hover:bg-surface disabled:border-rule disabled:text-ink-2"
  >
    {busy ? "starting…" : "Start scan"}
  </button>
);
