import { useEffect, useRef } from "react";

import type { FormError } from "../model/form-error.js";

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
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (error?.field === "targetDir") inputRef.current?.focus();
  }, [error]);
  return inputRef;
};

const TargetInput = ({
  inputRef,
  invalid,
  path,
  recentTargets,
  onChange,
  onBrowse,
}: {
  readonly inputRef: React.RefObject<HTMLInputElement | null>;
  readonly invalid: boolean;
  readonly path: string | null;
  readonly recentTargets: readonly string[];
  readonly onChange: (path: string | null) => void;
  readonly onBrowse: () => void;
}) => (
  <span className="flex gap-2">
    <input
      ref={inputRef}
      id="target-directory"
      type="text"
      name="target-directory"
      aria-invalid={invalid || undefined}
      aria-describedby={invalid ? TARGET_ERROR_ID : undefined}
      className={`${INPUT_CLASS} min-w-0 flex-1`}
      autoComplete="off"
      spellCheck={false}
      list={recentTargets.length === 0 ? undefined : RECENT_TARGETS_ID}
      placeholder="/path/to/repository…"
      value={path ?? ""}
      onChange={(event) => onChange(event.target.value || null)}
    />
    <button
      type="button"
      onClick={onBrowse}
      className="min-h-8 shrink-0 rounded-[2px] border border-control px-2 py-1 text-xs text-ink hover:bg-bg"
    >
      Browse…
    </button>
  </span>
);

export const TargetPicker = ({
  path,
  recentTargets,
  onChange,
  onBrowse,
  error = null,
}: {
  readonly error?: FormError | null;
  readonly path: string | null;
  readonly recentTargets: readonly string[];
  readonly onChange: (path: string | null) => void;
  readonly onBrowse: () => void;
}) => {
  const inputRef = useFocusOnError(error);
  const invalid = error?.field === "targetDir";
  return (
    <div className="space-y-1">
      <label
        htmlFor="target-directory"
        className="block space-y-1 text-xs text-ink-2"
      >
        <span>Target directory</span>
        <TargetInput
          inputRef={inputRef}
          invalid={invalid}
          path={path}
          recentTargets={recentTargets}
          onChange={onChange}
          onBrowse={onBrowse}
        />
        <RecentTargets targets={recentTargets} />
      </label>
      {invalid && (
        <p id={TARGET_ERROR_ID} role="alert" className="text-sm text-sev-high">
          {error.message}
        </p>
      )}
    </div>
  );
};
