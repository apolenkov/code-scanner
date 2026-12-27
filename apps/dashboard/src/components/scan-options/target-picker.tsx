import { useEffect, useState } from "react";

import type { FormError } from "../../model/errors/form-error.js";

const INPUT_CLASS =
  "w-full rounded-[2px] border border-control bg-surface px-2 py-1.5 text-xs text-ink";
const TARGET_ERROR_ID = "target-dir-error";
const RECENT_TARGETS_ID = "recent-targets";

const RecentTargets = ({ targets }: { readonly targets: readonly string[] }) =>
  targets.length === 0 ? null : (
    <datalist id={RECENT_TARGETS_ID}>
      {targets.map((target) => (
        <option key={target} value={target} />
      ))}
    </datalist>
  );

/** Focuses the field whenever a new error object targets it, even when the
 * message repeats. */
const useFocusOnError = (error: FormError | null) => {
  const [input, setInput] = useState<HTMLInputElement | null>(null);
  useEffect(() => {
    if (error?.field === "targetDir") input?.focus();
  }, [error, input]);
  return setInput;
};

interface TargetInputProps {
  readonly setInput: (element: HTMLInputElement | null) => void;
  readonly invalid: boolean;
  readonly path: string | null;
  readonly recentTargets: readonly string[];
  readonly onChange: (path: string | null) => void;
  readonly onBrowse: () => void;
}

const BrowseButton = ({ onBrowse }: { readonly onBrowse: () => void }) => (
  <button
    type="button"
    onClick={onBrowse}
    className="min-h-8 shrink-0 rounded-[2px] border border-control px-2 py-1 text-xs text-ink hover:bg-bg"
  >
    Browse…
  </button>
);

const TargetInput = ({
  setInput,
  invalid,
  path,
  recentTargets,
  onChange,
  onBrowse,
}: TargetInputProps) => (
  <span className="flex flex-wrap gap-2">
    <input
      ref={setInput}
      id="target-directory"
      type="text"
      name="target-directory"
      aria-invalid={invalid || undefined}
      aria-describedby={invalid ? TARGET_ERROR_ID : undefined}
      className={`${INPUT_CLASS} min-w-0 flex-1 max-sm:basis-full`}
      autoComplete="off"
      spellCheck={false}
      list={recentTargets.length === 0 ? undefined : RECENT_TARGETS_ID}
      placeholder="/path/to/repository…"
      value={path ?? ""}
      onChange={(event) => {
        onChange(event.target.value || null);
      }}
    />
    <BrowseButton onBrowse={onBrowse} />
  </span>
);

interface TargetPickerProps {
  readonly error?: FormError | null;
  readonly path: string | null;
  readonly recentTargets: readonly string[];
  readonly onChange: (path: string | null) => void;
  readonly onBrowse: () => void;
}

export const TargetPicker = (props: TargetPickerProps): React.JSX.Element => {
  const error = props.error ?? null;
  const setInput = useFocusOnError(error);
  const invalid = error?.field === "targetDir";
  return (
    <div className="space-y-1">
      <label htmlFor="target-directory" className="block space-y-1 text-xs text-ink-2">
        <span>Target directory</span>
        <TargetInput
          setInput={setInput}
          invalid={invalid}
          path={props.path}
          recentTargets={props.recentTargets}
          onChange={props.onChange}
          onBrowse={props.onBrowse}
        />
        <RecentTargets targets={props.recentTargets} />
      </label>
      {invalid && (
        <p id={TARGET_ERROR_ID} role="alert" className="text-sm text-sev-high">
          {error.message}
        </p>
      )}
    </div>
  );
};
